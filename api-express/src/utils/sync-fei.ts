import prisma from '~/prisma';
import { sanitize } from '~/utils/sanitize';
import { Fei, Prisma, User, UserRoles } from '@prisma/client';
import { carcassePriseEnChargeEnAvalWhere } from '~/utils/carcasse-prise-en-charge';
import { capture } from '~/third-parties/sentry';
import { z } from 'zod';
import type { SyncScope } from '~/utils/sync-scope';
import { SyncRejectedError } from '~/utils/sync-errors';
import { assertNoNewDeletedEntity } from '~/utils/deleted-entities';
import { assertCanDesignateEntityIds } from '~/utils/designated-entities';
import { isStaleWrite, nextVersion } from '~/utils/sync-version';
import { isAllowedPremierDetenteurUserId } from '~/utils/premier-detenteur-user-id';
import { assertCanDesignateBeforeActivation } from '~/utils/designation-compte-non-valide';

export interface SaveFeiResult {
  savedFei: Fei;
  existingFei: Fei | null;
  isDeleted: boolean;
}

const feiBodyZodSchema = z.object({
  date_mise_a_mort: z.string().optional().nullable(),
  commune_mise_a_mort: z.string().optional().nullable(),
  heure_mise_a_mort_premiere_carcasse: z.string().optional().nullable(),
  heure_evisceration_derniere_carcasse: z.string().optional().nullable(),
  created_by_user_id: z.string().optional().nullable(),
  creation_context: z.string().optional().nullable(),
  examinateur_initial_offline: z.boolean().optional().nullable(),
  examinateur_initial_user_id: z.string().optional().nullable(),
  examinateur_initial_approbation_mise_sur_le_marche: z.boolean().optional().nullable(),
  examinateur_initial_date_approbation_mise_sur_le_marche: z.string().optional().nullable(),
  consommateur_final_usage_domestique: z.string().optional().nullable(),
  premier_detenteur_offline: z.boolean().optional().nullable(),
  premier_detenteur_user_id: z.string().optional().nullable(),
  premier_detenteur_entity_id: z.string().optional().nullable(),
  premier_detenteur_name_cache: z.string().optional().nullable(),
});

export async function syncFei(
  numero: string,
  body: Prisma.FeiUncheckedCreateInput,
  user: User,
  scope: SyncScope,
  opts: { deletedEntityIds?: Set<string> } = {}
): Promise<SaveFeiResult> {
  let result = feiBodyZodSchema.safeParse(body);
  if (!result.success) {
    throw new Error(result.error.message);
  }
  let existingFei = await prisma.fei.findUnique({
    where: { numero },
  });

  if (!existingFei) {
    // Un chasseur formé (numéro CFEI) peut créer une fiche même si son compte n'est pas
    // encore activé : il peut la préparer, mais pas la transmettre (voir gate ci-dessous).
    const isExaminateurInitial = user.roles.includes(UserRoles.CHASSEUR) && !!user.numero_cfei;
    if (!isExaminateurInitial) {
      capture(new Error('Tentative de hack: seul un examinateur initial peut créer une fiche'), {
        extra: {
          body: body,
          feiNumero: numero,
        },
        user,
      });
      throw new SyncRejectedError('Seul un examinateur initial peut créer une fiche');
    }
  }

  if (existingFei?.deleted_at) {
    return { savedFei: existingFei, existingFei, isDeleted: true };
  }

  if (body.deleted_at) {
    if (!existingFei) {
      throw new Error('Fei not found');
    }
    const canDelete =
      user.roles.includes(UserRoles.CHASSEUR) && existingFei.examinateur_initial_user_id === user.id;
    if (!canDelete) {
      throw new SyncRejectedError('Vous ne pouvez pas supprimer cette fiche');
    }
    // Une fois une carcasse prise en charge en aval, la fiche ne peut plus être supprimée par le
    // chasseur.
    const carcassesPrisesEnChargeEnAval = await prisma.carcasse.count({
      where: { fei_numero: numero, deleted_at: null, ...carcassePriseEnChargeEnAvalWhere },
    });
    if (carcassesPrisesEnChargeEnAval > 0) {
      throw new SyncRejectedError('Vous ne pouvez pas supprimer cette fiche');
    }
    if (isStaleWrite(existingFei, body.version, user)) {
      await prisma.carcasse.updateMany({ where: { fei_numero: numero }, data: { updated_at: new Date() } });
      throw new SyncRejectedError('Version obsolète');
    }
    const deletedFei = await prisma.fei.update({
      where: { numero },
      data: { deleted_at: body.deleted_at, ...nextVersion(user.id) },
    });
    await prisma.carcasse.updateMany({
      where: { fei_numero: numero },
      data: { deleted_at: body.deleted_at, ...nextVersion(user.id) },
    });
    await prisma.carcasseIntermediaire.updateMany({
      where: { fei_numero: numero },
      data: { deleted_at: body.deleted_at, ...nextVersion(user.id) },
    });
    return { savedFei: deletedFei, existingFei, isDeleted: true };
  }

  // Deny by default : jusqu'ici seules la création et la suppression étaient gardées, n'importe
  // quel compte activé pouvait écraser les champs d'une fiche tierce en connaissant son numéro.
  if (existingFei && !(await scope.canWriteFei(existingFei))) {
    throw new SyncRejectedError("Vous n'avez pas accès à cette fiche");
  }

  // Version périmée : on ne l'écrit pas. Le delta du client (/carcasse) se fonde sur
  // `carcasse.updated_at` et charge les fiches par leurs carcasses : on touche donc les carcasses pour
  // qu'il récupère la version à jour.
  if (existingFei && isStaleWrite(existingFei, body.version, user)) {
    await prisma.carcasse.updateMany({ where: { fei_numero: numero }, data: { updated_at: new Date() } });
    throw new SyncRejectedError('Version obsolète');
  }

  // Les colonnes de rattachement (créateur, examinateur initial, premier détenteur) sont celles sur
  // lesquelles `canWriteFei` accorde l'écriture : un détenteur aval, qui n'accède à la fiche que
  // parce qu'il en détient des carcasses, ne peut pas s'y inscrire — il garderait l'accès une fois
  // les carcasses parties et évincerait le premier détenteur désigné. Comme pour les colonnes
  // réservées au SVI dans `sync-carcasse`, on ignore la valeur au lieu de rejeter la fiche.
  const canWriteOwnership = !existingFei || scope.isFeiOwner(existingFei);
  if (canWriteOwnership) {
    await assertNoNewDeletedEntity(body, existingFei, ['premier_detenteur_entity_id'], opts.deletedEntityIds);
    // le premier détenteur désigné est renvoyé avec les carcasses : pas d'entité confidentielle inconnue
    const premierDetenteurEntityId = body.premier_detenteur_entity_id;
    if (premierDetenteurEntityId && premierDetenteurEntityId !== existingFei?.premier_detenteur_entity_id) {
      await assertCanDesignateEntityIds([premierDetenteurEntityId], numero, user);
    }
    // Le premier détenteur de la fiche est recopié sur ses carcasses comme prochain détenteur.
    await assertCanDesignateBeforeActivation({
      user,
      entityId: premierDetenteurEntityId,
      currentUserIds: [],
      currentEntityIds: [existingFei?.premier_detenteur_entity_id],
      context: { kind: 'fei', numero },
    });
  }

  // L'approbation de mise sur le marché est la signature réglementaire de l'examinateur initial.
  // Elle est portée par la fiche, donc `canWriteFei` seul l'ouvrirait à tout détenteur aval qui
  // détient une carcasse — un ETG pourrait la poser ou l'effacer sans que rien ne le signale, cette
  // écriture-là réussissant silencieusement. `isFeiOwner` seul serait à l'inverse trop strict :
  // quand une asso est désignée premier détenteur, c'est un de ses membres qui valide, et il n'est
  // rattaché à la fiche que par son entité (voir `isPremierDetenteur`, chasseur-fei.tsx).
  const canWriteApprobationExaminateur =
    !existingFei || scope.isFeiOwner(existingFei) || scope.isPremierDetenteur(existingFei);

  // Les données de l'examen initial (date, lieu, heures) n'appartiennent qu'à l'examinateur qui l'a
  // fait. Elles sont recopiées sur toutes les carcasses de la fiche (`syncCarcasseDates`), donc un
  // détenteur aval qui pourrait les écrire réécrirait toute la fiche. Valeur ignorée, comme plus haut.
  const isExaminateur = !existingFei || existingFei.examinateur_initial_user_id === user.id;
  // Ce que le premier détenteur garde pour sa consommation est son choix à lui.
  const isPremierDetenteur = !existingFei || scope.isPremierDetenteur(existingFei);

  const nextFei: Prisma.FeiUncheckedUpdateInput = {
    is_synced: true,
  };

  if (isExaminateur && body.hasOwnProperty(Prisma.FeiScalarFieldEnum.date_mise_a_mort)) {
    nextFei.date_mise_a_mort = body.date_mise_a_mort || null;
  }
  if (
    isPremierDetenteur &&
    body.hasOwnProperty(Prisma.FeiScalarFieldEnum.consommateur_final_usage_domestique)
  ) {
    nextFei.consommateur_final_usage_domestique = body.consommateur_final_usage_domestique
      ? sanitize(body.consommateur_final_usage_domestique as string)
      : null;
  }
  if (isExaminateur && body.hasOwnProperty(Prisma.FeiScalarFieldEnum.creation_context)) {
    const contextSlug = body.creation_context;
    // le slug vient d'un paramètre d'URL libre (lien de création de fiche) : un slug inconnu est ignoré,
    // il ne doit pas bloquer la synchro de la fiche
    const isKnownContext =
      contextSlug === 'zacharie' ||
      (!!contextSlug && !!(await prisma.apiKey.findFirst({ where: { slug_for_context: contextSlug } })));
    if (isKnownContext) {
      nextFei.creation_context = sanitize(contextSlug as string);
    }
  }
  if (isExaminateur && body.hasOwnProperty(Prisma.FeiScalarFieldEnum.commune_mise_a_mort)) {
    nextFei.commune_mise_a_mort = body.commune_mise_a_mort
      ? sanitize(body.commune_mise_a_mort as string)
      : null;
  }
  if (isExaminateur && body.hasOwnProperty(Prisma.FeiScalarFieldEnum.heure_mise_a_mort_premiere_carcasse)) {
    nextFei.heure_mise_a_mort_premiere_carcasse = body.heure_mise_a_mort_premiere_carcasse
      ? sanitize(body.heure_mise_a_mort_premiere_carcasse as string)
      : null;
  }
  if (isExaminateur && body.hasOwnProperty(Prisma.FeiScalarFieldEnum.heure_evisceration_derniere_carcasse)) {
    nextFei.heure_evisceration_derniere_carcasse = body.heure_evisceration_derniere_carcasse
      ? sanitize(body.heure_evisceration_derniere_carcasse as string)
      : null;
  }

  /*
  *
  *
  * *

  Examinateur initial

  */

  // L'examinateur initial est celui qui crée la fiche, et il ne change plus ensuite : c'est lui qui
  // signe l'examen et peut supprimer la fiche. La valeur du corps est toujours ignorée, sinon le
  // premier détenteur pourrait se déclarer examinateur, ou le créateur imputer la fiche à un autre.
  if (!existingFei) {
    nextFei.examinateur_initial_user_id = user.id;
  }
  if (isExaminateur && body.hasOwnProperty(Prisma.FeiScalarFieldEnum.examinateur_initial_offline)) {
    nextFei.examinateur_initial_offline = body.examinateur_initial_offline || null;
  }
  if (
    canWriteApprobationExaminateur &&
    body.hasOwnProperty(Prisma.FeiScalarFieldEnum.examinateur_initial_approbation_mise_sur_le_marche)
  ) {
    nextFei.examinateur_initial_approbation_mise_sur_le_marche =
      body.examinateur_initial_approbation_mise_sur_le_marche || null;
  }
  if (
    canWriteApprobationExaminateur &&
    body.hasOwnProperty(Prisma.FeiScalarFieldEnum.examinateur_initial_date_approbation_mise_sur_le_marche)
  ) {
    nextFei.examinateur_initial_date_approbation_mise_sur_le_marche =
      body.examinateur_initial_date_approbation_mise_sur_le_marche || null;
  }

  /*
  *
  *
  * *

  Premier détenteur

  */

  if (
    canWriteOwnership &&
    body.hasOwnProperty(Prisma.FeiScalarFieldEnum.premier_detenteur_user_id) &&
    (await isAllowedPremierDetenteurUserId(
      body.premier_detenteur_user_id,
      [existingFei?.premier_detenteur_user_id],
      user
    ))
  ) {
    nextFei.premier_detenteur_user_id = body.premier_detenteur_user_id
      ? sanitize(body.premier_detenteur_user_id as string)
      : null;
  }
  // Posé par celui qui valide pour le premier détenteur, membre de l'asso désignée compris.
  if (
    canWriteApprobationExaminateur &&
    body.hasOwnProperty(Prisma.FeiScalarFieldEnum.premier_detenteur_offline)
  ) {
    nextFei.premier_detenteur_offline = body.premier_detenteur_offline ?? null;
  }
  if (canWriteOwnership && body.hasOwnProperty(Prisma.FeiScalarFieldEnum.premier_detenteur_entity_id)) {
    nextFei.premier_detenteur_entity_id = body.premier_detenteur_entity_id
      ? sanitize(body.premier_detenteur_entity_id as string)
      : null;
  }
  if (canWriteOwnership && body.hasOwnProperty(Prisma.FeiScalarFieldEnum.premier_detenteur_name_cache)) {
    nextFei.premier_detenteur_name_cache = body.premier_detenteur_name_cache
      ? sanitize(body.premier_detenteur_name_cache as string)
      : null;
  }

  const savedFei = existingFei
    ? await prisma.fei.update({
        where: { numero },
        data: { ...nextFei, ...nextVersion(user.id) },
      })
    : await prisma.fei.create({
        data: {
          ...(nextFei as Prisma.FeiUncheckedCreateInput),
          numero,
          created_by_user_id: user.id,
        },
      });

  if (!existingFei) {
    existingFei = savedFei;
  }

  return { savedFei, existingFei, isDeleted: false };
}
