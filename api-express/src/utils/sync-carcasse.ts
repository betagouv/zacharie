import prisma from '~/prisma';

import {
  Carcasse,
  CarcasseModificationRequestStatus,
  CarcasseModificationRequestType,
  CarcasseStatus,
  EntityRelationStatus,
  EntityRelationType,
  EntityTypes,
  Fei,
  FeiOwnerRole,
  IPM1Decision,
  Prisma,
  User,
  UserRoles,
} from '@prisma/client';
import dayjs from 'dayjs';
import { TRICHINE_FEATURE_ENABLED } from '~/config';
import type { SyncScope } from '~/utils/sync-scope';
import {
  carcasseAcceptableAutomatiquementWhere,
  isCarcassePriseEnChargeEnAval,
} from '~/utils/carcasse-prise-en-charge';
import { SyncRejectedError } from '~/utils/sync-errors';
import { assertNoNewDeletedEntity } from '~/utils/deleted-entities';
import { assertCanDesignateEntityIds } from '~/utils/designated-entities';
import { carcasseHasResultatTrichineNegatif, TRICHINE_ESPECE_CONCERNEE } from '~/utils/trichine';
import { isStaleWrite, nextVersion } from '~/utils/sync-version';
import { isAllowedPremierDetenteurUserId } from '~/utils/premier-detenteur-user-id';
import { capture } from '~/third-parties/sentry';
import { assertCanDesignateBeforeActivation } from '~/utils/designation-compte-non-valide';
import { isCarcasseFrozenBySvi } from '~/utils/is-carcasse-frozen-by-svi';
import { normalizePartageDestinataires } from '~/utils/partage-entre-chasseurs';

export interface SaveCarcasseResult {
  savedCarcasse: Carcasse;
  existingCarcasse: Carcasse;
  isDeleted: boolean;
}

// opts permet au /sync en masse d'éviter les requêtes redondantes quand on synchronise beaucoup
// de carcasses de la même fiche d'un coup :
// - existingFei : fiche déjà chargée par l'appelant (évite un findUnique par carcasse)
// - existingCarcasse : carcasse déjà chargée par l'appelant (évite un findFirst par carcasse).
//   `undefined` = pas fournie (on requête), `null` = fournie et absente en base (on crée).
// - ensuredRelations : relation CAN_TRANSMIT en cours ou faite dans ce lot, par entité (évite un
//   findFirst/create par carcasse pour le même destinataire, et les doublons en sync parallèle).
// - deletedEntityIds : entités supprimées parmi celles référencées par le lot (évite une requête
//   par carcasse).
interface SyncCarcasseOpts {
  existingFei?: Fei | null;
  existingCarcasse?: Carcasse | null;
  ensuredRelations?: Map<string, Promise<void>>;
  deletedEntityIds?: Set<string>;
}

export async function syncCarcasse(
  fei_numero: string,
  zacharie_carcasse_id: string,
  body: Prisma.CarcasseUncheckedCreateInput,
  user: User,
  scope: SyncScope,
  opts: SyncCarcasseOpts = {}
): Promise<SaveCarcasseResult> {
  if (!fei_numero) {
    throw new Error('Le numéro de fiche est obligatoire');
  }
  const existingFei =
    opts.existingFei !== undefined
      ? opts.existingFei
      : await prisma.fei.findUnique({
          where: { numero: fei_numero },
        });
  if (!existingFei) {
    throw new Error('Fiche non trouvée');
  }
  if (!zacharie_carcasse_id) {
    throw new Error('Le numéro de la carcasse est obligatoire');
  }
  // Tant que le compte n'est pas activé (CFEI non validé), l'examinateur initial peut préparer
  // sa fiche et désigner le premier détenteur (next_owner = PREMIER_DETENTEUR), mais pas la
  // transmettre en aval : on rejette l'assignation d'un prochain détenteur au-delà du 1er détenteur.
  if (!user.activated) {
    const transmitsToNextDetenteur =
      !!body.next_owner_role &&
      body.next_owner_role !== FeiOwnerRole.PREMIER_DETENTEUR &&
      body.next_owner_role !== FeiOwnerRole.EXAMINATEUR_INITIAL;
    if (transmitsToNextDetenteur) {
      // Erreur transitoire, pas un `SyncRejectedError` : `activated` bascule dès que l'admin valide
      // le compte, et le client doit repousser la carcasse à ce moment-là sans recharger l'app.
      throw new Error('Votre compte doit être validé avant de pouvoir transmettre une fiche');
    }
  }
  let existingCarcasse =
    opts.existingCarcasse !== undefined
      ? opts.existingCarcasse
      : await prisma.carcasse.findFirst({
          where: {
            zacharie_carcasse_id: zacharie_carcasse_id,
            fei_numero: fei_numero,
          },
        });
  // Deny by default : on ne modifie une carcasse que si elle est dans le périmètre de
  // l'utilisateur, et on n'en crée une que sur une fiche à laquelle il participe.
  if (existingCarcasse) {
    // Les droits par rôle se lisent sur la fiche du corps : elle doit être celle de la carcasse.
    if (existingCarcasse.fei_numero !== fei_numero) {
      throw new SyncRejectedError("Cette carcasse n'appartient pas à cette fiche");
    }
    if (!(await scope.canWriteCarcasse(existingCarcasse.zacharie_carcasse_id))) {
      throw new SyncRejectedError("Vous n'avez pas accès à cette carcasse");
    }
  } else if (!(await scope.canWriteFei(existingFei))) {
    throw new SyncRejectedError("Vous n'avez pas accès à cette fiche");
  }
  // Le commerce de détail ne fait que consulter les carcasses qu'on lui livre : son application
  // n'écrit jamais une carcasse. Destinataire de la carcasse, il passerait sinon les droits du
  // détenteur en cours (transmission, refus, statut).
  if (user.roles.includes(UserRoles.COMMERCE_DE_DETAIL)) {
    throw new SyncRejectedError('Vous ne pouvez pas modifier cette carcasse');
  }
  if (existingCarcasse) {
    // Version périmée : on ne l'écrit pas, et on touche `updated_at` pour que le prochain delta du
    // client (/carcasse, fondé sur `carcasse.updated_at`) lui apporte la version à jour.
    if (isStaleWrite(existingCarcasse, body.version, user)) {
      await prisma.carcasse.update({
        where: { zacharie_carcasse_id: existingCarcasse.zacharie_carcasse_id },
        data: { updated_at: new Date() },
      });
      throw new SyncRejectedError('Version obsolète');
    }
  }

  // Avant la création : un refus ne doit pas laisser de carcasse nue en base.
  await assertCanDesignateBeforeActivation({
    user,
    userId: body.hasOwnProperty('next_owner_user_id') ? body.next_owner_user_id : null,
    entityId: body.hasOwnProperty('next_owner_entity_id') ? body.next_owner_entity_id : null,
    currentUserIds: [existingCarcasse?.next_owner_user_id],
    currentEntityIds: [existingCarcasse?.next_owner_entity_id],
    context: { kind: 'carcasse', fei_numero, zacharie_carcasse_id, next_owner_role: body.next_owner_role },
  });

  const isJustCreated = !existingCarcasse;
  if (!existingCarcasse) {
    const numeroBracelet = body.numero_bracelet;
    if (!numeroBracelet) {
      throw new Error('Le numéro de marquage est obligatoire');
    }

    try {
      existingCarcasse = await prisma.carcasse.create({
        data: {
          zacharie_carcasse_id,
          fei_numero,
          numero_bracelet: body.numero_bracelet,
          // le créateur est l'auteur de la requête, jamais une valeur fournie par le client
          created_by_user_id: user.id,
          created_at: body.created_at ?? undefined, // pour garder le même ordre de tri des carcasses dans le frontend
          is_synced: true,
        },
      });
    } catch (error) {
      const isUniqueViolation =
        error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
      if (!isUniqueViolation) throw error;
      existingCarcasse = await prisma.carcasse.findUnique({ where: { zacharie_carcasse_id } });
      if (!existingCarcasse) throw error;
      if (existingCarcasse.fei_numero !== fei_numero) {
        throw new SyncRejectedError("Cette carcasse n'appartient pas à cette fiche");
      }
    }
    // La ligne créée n'a encore aucune colonne de rattachement — celles-ci ne sont écrites que par
    // l'update en fin de fonction. On accorde l'accès tout de suite, pour les sections suivantes de
    // la même requête (intermédiaire, demande de modification) qui portent sur cette carcasse.
    // Attention : la portée s'arrête à la requête. Si l'update en fin de fonction échoue, la ligne
    // nue survit sans colonne de rattachement, donc hors du périmètre de tout le monde — au prochain
    // envoi elle passe par `canWriteCarcasse` (elle existe désormais) et se fait refuser
    // définitivement. Cas connu, non traité.
    scope.grant(zacharie_carcasse_id);
  }

  // Le premier détenteur porté par la carcasse est une copie de la fiche. Pour un détenteur aval, on
  // prend la valeur de la fiche plutôt que celle du corps de la requête : sinon il s'inscrit comme
  // premier détenteur. Il peut toujours ajouter une carcasse manquante — elle hérite simplement de la
  // fiche. L'examinateur initial, lui, est toujours repris de la fiche, quel que soit l'auteur.
  const canWriteOwnership = scope.isFeiOwner(existingFei);

  // Chaque groupe de champs appartient à un rôle. Pour un autre utilisateur, la valeur du corps est
  // ignorée au lieu de rejeter la carcasse : le client renvoie toujours la carcasse entière, avec les
  // champs des autres rôles tels qu'il les a reçus.
  // L'examen (anomalies, signature) n'appartient qu'à l'examinateur qui l'a fait.
  const isExaminateur = existingFei.examinateur_initial_user_id === user.id;
  // Stockage, transport et consommation personnelle sont les choix du premier détenteur.
  const isPremierDetenteur = scope.isPremierDetenteur(existingFei);
  // Même règle que `canWriteApprobationExaminateur` dans `sync-fei` : la carcasse en porte une copie.
  const canWriteApprobationExaminateur = canWriteOwnership || isPremierDetenteur;
  // Un intermédiaire peut ajouter une carcasse manquante (demande NEW_CARCASSE) : il en saisit
  // l'identité (numéro, espèce, nombre), pas l'examen.
  const isCreator = existingCarcasse.created_by_user_id === user.id;
  const canWriteIdentity = isExaminateur || isCreator;
  const isSvi = user.roles.includes(UserRoles.SVI);
  // La transmission (détenteurs, SVI assigné) et la décision de l'intermédiaire (refus, manque,
  // clôture) n'appartiennent qu'au détenteur en cours : le détenteur actuel ou le prochain détenteur
  // de la carcasse enregistrée. Tant que la carcasse est chez les chasseurs (pas encore de détenteur
  // aval), les rattachés à la fiche les écrivent aussi : l'examinateur désigne le premier détenteur
  // et le lui transmet avant d'en être un.
  function isUserOrEntityOfUser(userId: string | null, entityId: string | null): boolean {
    return (!!userId && userId === user.id) || (!!entityId && scope.entityIds.includes(entityId));
  }
  const isChezLesChasseurs =
    !existingCarcasse.current_owner_role ||
    existingCarcasse.current_owner_role === FeiOwnerRole.EXAMINATEUR_INITIAL ||
    existingCarcasse.current_owner_role === FeiOwnerRole.PREMIER_DETENTEUR;
  const canWriteTransmission =
    isJustCreated ||
    isUserOrEntityOfUser(existingCarcasse.current_owner_user_id, existingCarcasse.current_owner_entity_id) ||
    isUserOrEntityOfUser(existingCarcasse.next_owner_user_id, existingCarcasse.next_owner_entity_id) ||
    (isChezLesChasseurs && canWriteApprobationExaminateur);
  // Un refus ou un manque déjà enregistré n'est levé ou réécrit que par l'entité qui l'a déclaré :
  // sa ligne d'intermédiaire, pointée par `intermediaire_carcasse_refus_intermediaire_id`, doit être
  // celle d'une entité de l'utilisateur.
  let ownsExistingDecision: boolean | undefined;
  async function canWriteDecisionIntermediaire(): Promise<boolean> {
    if (!canWriteTransmission) return false;
    const refusIntermediaireId = existingCarcasse!.intermediaire_carcasse_refus_intermediaire_id;
    if (!refusIntermediaireId) return true;
    if (ownsExistingDecision === undefined) {
      const line = await prisma.carcasseIntermediaire.findFirst({
        where: {
          zacharie_carcasse_id: existingCarcasse!.zacharie_carcasse_id,
          intermediaire_id: refusIntermediaireId,
        },
        select: { intermediaire_entity_id: true },
      });
      ownsExistingDecision = !!line && scope.entityIds.includes(line.intermediaire_entity_id);
    }
    return ownsExistingDecision;
  }
  const decisionFields = [
    Prisma.CarcasseScalarFieldEnum.intermediaire_carcasse_manquante,
    Prisma.CarcasseScalarFieldEnum.intermediaire_carcasse_refus_intermediaire_id,
    Prisma.CarcasseScalarFieldEnum.intermediaire_carcasse_refus_motif,
  ] as const;
  const changesDecision = decisionFields.some((field) => {
    if (!body.hasOwnProperty(field)) return false;
    if (field === Prisma.CarcasseScalarFieldEnum.intermediaire_carcasse_manquante) {
      return !!body[field] !== !!existingCarcasse!.intermediaire_carcasse_manquante;
    }
    return (body[field] ?? null) !== (existingCarcasse![field] ?? null);
  });
  const canWriteDecision = changesDecision ? await canWriteDecisionIntermediaire() : true;

  if (body.deleted_at) {
    // L'examinateur ou le premier détenteur suppriment une carcasse tant qu'elle n'est pas prise en
    // charge en aval. L'auteur d'une carcasse ajoutée en aval la supprime en annulant sa demande, tant
    // que le SVI n'est pas passé dessus (même règle que l'annulation côté client). Au-delà, la
    // suppression passe par le superadmin.
    const canDelete =
      isExaminateur || isPremierDetenteur
        ? !isCarcassePriseEnChargeEnAval(existingCarcasse)
        : isCreator && (await canCreatorCancelCarcasse(existingCarcasse, isJustCreated, user));
    if (!canDelete) {
      throw new SyncRejectedError('Vous ne pouvez pas supprimer cette carcasse');
    }
    // existingCarcasse est garantie non-nulle ici (créée juste au-dessus si absente).
    const deletedCarcasse = await prisma.carcasse.update({
      where: {
        zacharie_carcasse_id: existingCarcasse.zacharie_carcasse_id,
      },
      data: {
        deleted_at: body.deleted_at,
        is_synced: true,
        ...nextVersion(user.id),
      },
    });
    await prisma.carcasseIntermediaire.updateMany({
      where: { zacharie_carcasse_id: existingCarcasse.zacharie_carcasse_id },
      data: { deleted_at: body.deleted_at, ...nextVersion(user.id) },
    });
    return { savedCarcasse: deletedCarcasse, existingCarcasse, isDeleted: true };
  }

  // Avant toute écriture : le bloc `next_owner_entity_id` plus bas crée une relation vers l'entité.
  await assertNoNewDeletedEntity(
    body,
    existingCarcasse,
    [
      'next_owner_entity_id',
      ...(isPremierDetenteur ? (['premier_detenteur_depot_entity_id'] as const) : []),
      ...(canWriteOwnership ? (['premier_detenteur_entity_id'] as const) : []),
    ],
    opts.deletedEntityIds
  );

  // Une entité désignée sur la carcasse est ensuite renvoyée par GET /carcasse (et /user/my-relations
  // via la relation CAN_TRANSMIT créée plus bas) : on refuse une entité confidentielle (CCG,
  // association, circuit court, particulier…) que l'utilisateur ne connaît pas déjà.
  // Seuls les champs que l'utilisateur écrit réellement sont vérifiés (les autres sont ignorés plus bas).
  await assertCanDesignateEntities(
    body,
    existingCarcasse,
    existingFei,
    [
      ...(canWriteTransmission
        ? ([
            Prisma.CarcasseScalarFieldEnum.next_owner_entity_id,
            Prisma.CarcasseScalarFieldEnum.current_owner_entity_id,
            Prisma.CarcasseScalarFieldEnum.prev_owner_entity_id,
            Prisma.CarcasseScalarFieldEnum.svi_entity_id,
          ] as const)
        : []),
      ...(canWriteOwnership ? ([Prisma.CarcasseScalarFieldEnum.premier_detenteur_entity_id] as const) : []),
      ...(isPremierDetenteur
        ? ([
            Prisma.CarcasseScalarFieldEnum.premier_detenteur_depot_entity_id,
            Prisma.CarcasseScalarFieldEnum.premier_detenteur_prochain_detenteur_id_cache,
          ] as const)
        : []),
    ],
    user
  );

  // Pas de gel après l'inspection SVI : toute écriture est tracée (logs, `version_user_id`), donc une
  // modification tardive se retrouve. On préfère pouvoir corriger que bloquer à tort.
  const nextCarcasse: Prisma.CarcasseUncheckedUpdateInput = {
    is_synced: true,
  };

  // Les colonnes qui nomment l'auteur d'une action : l'auteur est toujours l'utilisateur courant, qui
  // agit pour une entité dont il est membre. Une valeur déjà enregistrée est conservée telle quelle.
  function actorUserId(field: keyof Carcasse): string | null | undefined {
    const value = body[field as keyof typeof body] as string | null | undefined;
    if (!value || value === existingCarcasse![field]) return value;
    return user.id;
  }
  function isAllowedActorEntityId(field: keyof Carcasse): boolean {
    const value = body[field as keyof typeof body] as string | null | undefined;
    return !value || value === existingCarcasse![field] || scope.entityIds.includes(value);
  }

  if (
    canWriteIdentity &&
    !isCarcasseFrozenBySvi(existingCarcasse) &&
    body.hasOwnProperty(Prisma.CarcasseScalarFieldEnum.numero_bracelet)
  ) {
    nextCarcasse.numero_bracelet = body.numero_bracelet;
  }
  if (canWriteIdentity && body.hasOwnProperty(Prisma.CarcasseScalarFieldEnum.heure_evisceration)) {
    nextCarcasse.heure_evisceration = body.heure_evisceration;
  }
  if (canWriteIdentity && body.hasOwnProperty(Prisma.CarcasseScalarFieldEnum.type)) {
    nextCarcasse.type = body[Prisma.CarcasseScalarFieldEnum.type];
  }
  if (canWriteIdentity && body.hasOwnProperty(Prisma.CarcasseScalarFieldEnum.date_mise_a_mort)) {
    nextCarcasse.date_mise_a_mort = body.date_mise_a_mort;
  }
  if (canWriteIdentity && body.hasOwnProperty(Prisma.CarcasseScalarFieldEnum.nombre_d_animaux)) {
    nextCarcasse.nombre_d_animaux = Number(body[Prisma.CarcasseScalarFieldEnum.nombre_d_animaux]);
  }
  if (canWriteIdentity && body.hasOwnProperty(Prisma.CarcasseScalarFieldEnum.heure_mise_a_mort)) {
    nextCarcasse.heure_mise_a_mort = body[Prisma.CarcasseScalarFieldEnum.heure_mise_a_mort];
  }
  if (
    canWriteIdentity &&
    body.hasOwnProperty(Prisma.CarcasseScalarFieldEnum.heure_mise_a_mort_premiere_carcasse_fei)
  ) {
    nextCarcasse.heure_mise_a_mort_premiere_carcasse_fei =
      body[Prisma.CarcasseScalarFieldEnum.heure_mise_a_mort_premiere_carcasse_fei];
  }
  if (
    isPremierDetenteur &&
    body.hasOwnProperty(Prisma.CarcasseScalarFieldEnum.consommateur_final_usage_domestique)
  ) {
    nextCarcasse.consommateur_final_usage_domestique =
      body[Prisma.CarcasseScalarFieldEnum.consommateur_final_usage_domestique];
  }
  if (isPremierDetenteur && body.hasOwnProperty(Prisma.CarcasseScalarFieldEnum.partage_entre_chasseurs_at)) {
    nextCarcasse.partage_entre_chasseurs_at = body[Prisma.CarcasseScalarFieldEnum.partage_entre_chasseurs_at];
  }
  // les emails donnent l'accès à la carcasse : ils viennent toujours de la liste des chasseurs
  if (
    isPremierDetenteur &&
    body.hasOwnProperty(Prisma.CarcasseScalarFieldEnum.partage_entre_chasseurs_destinataires)
  ) {
    const destinataires = normalizePartageDestinataires(
      body[Prisma.CarcasseScalarFieldEnum.partage_entre_chasseurs_destinataires]
    );
    nextCarcasse.partage_entre_chasseurs_destinataires = destinataires;
    nextCarcasse.partage_entre_chasseurs_emails = destinataires.map((chasseur) => chasseur.email);
  }
  if (
    canWriteIdentity &&
    body.hasOwnProperty(Prisma.CarcasseScalarFieldEnum.heure_evisceration_derniere_carcasse_fei)
  ) {
    nextCarcasse.heure_evisceration_derniere_carcasse_fei =
      body[Prisma.CarcasseScalarFieldEnum.heure_evisceration_derniere_carcasse_fei];
  }
  if (canWriteIdentity && body.hasOwnProperty(Prisma.CarcasseScalarFieldEnum.espece)) {
    nextCarcasse.espece = body[Prisma.CarcasseScalarFieldEnum.espece];
  }
  if (
    isExaminateur &&
    body.hasOwnProperty(Prisma.CarcasseScalarFieldEnum.examinateur_carcasse_sans_anomalie)
  ) {
    const nextValue = body[Prisma.CarcasseScalarFieldEnum.examinateur_carcasse_sans_anomalie];
    nextCarcasse.examinateur_carcasse_sans_anomalie = nextValue;
    if (nextValue === true) {
      nextCarcasse.examinateur_anomalies_carcasse = [];
      nextCarcasse.examinateur_anomalies_abats = [];
    }
  }
  if (body.hasOwnProperty(Prisma.CarcasseScalarFieldEnum.examinateur_initial_offline)) {
    // Même règle que la fiche (`sync-fei`) : seul l'examinateur l'écrit.
    nextCarcasse.examinateur_initial_offline = isExaminateur
      ? body[Prisma.CarcasseScalarFieldEnum.examinateur_initial_offline]
      : existingFei.examinateur_initial_offline;
  }
  if (body.hasOwnProperty(Prisma.CarcasseScalarFieldEnum.examinateur_initial_user_id)) {
    // Copie de la fiche, que la synchro ne modifie jamais (voir `sync-fei`).
    nextCarcasse.examinateur_initial_user_id = existingFei.examinateur_initial_user_id;
  }
  if (
    canWriteApprobationExaminateur &&
    body.hasOwnProperty(Prisma.CarcasseScalarFieldEnum.examinateur_initial_approbation_mise_sur_le_marche)
  ) {
    nextCarcasse.examinateur_initial_approbation_mise_sur_le_marche =
      body[Prisma.CarcasseScalarFieldEnum.examinateur_initial_approbation_mise_sur_le_marche];
  }
  if (
    canWriteApprobationExaminateur &&
    body.hasOwnProperty(
      Prisma.CarcasseScalarFieldEnum.examinateur_initial_date_approbation_mise_sur_le_marche
    )
  ) {
    nextCarcasse.examinateur_initial_date_approbation_mise_sur_le_marche =
      body[Prisma.CarcasseScalarFieldEnum.examinateur_initial_date_approbation_mise_sur_le_marche];
  }
  if (isExaminateur && body.hasOwnProperty(Prisma.CarcasseScalarFieldEnum.examinateur_anomalies_carcasse)) {
    const anomaliesCarcasses = (body.examinateur_anomalies_carcasse as string[]) || [];
    nextCarcasse.examinateur_anomalies_carcasse = anomaliesCarcasses.filter(Boolean);
  }
  if (isExaminateur && body.hasOwnProperty(Prisma.CarcasseScalarFieldEnum.examinateur_anomalies_abats)) {
    const anomaliesAbats = (body.examinateur_anomalies_abats as string[]) || [];
    nextCarcasse.examinateur_anomalies_abats = anomaliesAbats.filter(Boolean);
  }
  if (isExaminateur && body.hasOwnProperty(Prisma.CarcasseScalarFieldEnum.examinateur_commentaire)) {
    nextCarcasse.examinateur_commentaire = body[Prisma.CarcasseScalarFieldEnum.examinateur_commentaire];
  }
  if (isExaminateur && body.hasOwnProperty(Prisma.CarcasseScalarFieldEnum.examinateur_signed_at)) {
    nextCarcasse.examinateur_signed_at = body.examinateur_signed_at;
  }
  // Un détenteur aval qui renvoie la carcasse au premier détenteur efface stockage et transport (il
  // les choisira de nouveau) : tout le monde peut les effacer, seul le premier détenteur les remplit.
  const canWritePremierDetenteurChoice = (value: unknown) => isPremierDetenteur || value == null;
  if (
    canWritePremierDetenteurChoice(body.premier_detenteur_depot_entity_id) &&
    body.hasOwnProperty(Prisma.CarcasseScalarFieldEnum.premier_detenteur_depot_entity_id)
  ) {
    nextCarcasse.premier_detenteur_depot_entity_id = body.premier_detenteur_depot_entity_id || null;
  }
  if (
    canWritePremierDetenteurChoice(body.premier_detenteur_depot_entity_name_cache) &&
    body.hasOwnProperty(Prisma.CarcasseScalarFieldEnum.premier_detenteur_depot_entity_name_cache)
  ) {
    nextCarcasse.premier_detenteur_depot_entity_name_cache =
      body.premier_detenteur_depot_entity_name_cache || null;
  }
  if (
    canWritePremierDetenteurChoice(body.premier_detenteur_depot_type) &&
    body.hasOwnProperty(Prisma.CarcasseScalarFieldEnum.premier_detenteur_depot_type)
  ) {
    nextCarcasse.premier_detenteur_depot_type = body.premier_detenteur_depot_type || null;
  }
  if (
    canWritePremierDetenteurChoice(body.premier_detenteur_depot_ccg_at) &&
    body.hasOwnProperty(Prisma.CarcasseScalarFieldEnum.premier_detenteur_depot_ccg_at)
  ) {
    nextCarcasse.premier_detenteur_depot_ccg_at = body.premier_detenteur_depot_ccg_at || null;
  }
  if (
    canWritePremierDetenteurChoice(body.premier_detenteur_transport_type) &&
    body.hasOwnProperty(Prisma.CarcasseScalarFieldEnum.premier_detenteur_transport_type)
  ) {
    nextCarcasse.premier_detenteur_transport_type = body.premier_detenteur_transport_type || null;
  }
  if (
    canWritePremierDetenteurChoice(body.premier_detenteur_transport_date) &&
    body.hasOwnProperty(Prisma.CarcasseScalarFieldEnum.premier_detenteur_transport_date)
  ) {
    nextCarcasse.premier_detenteur_transport_date = body.premier_detenteur_transport_date || null;
  }
  if (
    isPremierDetenteur &&
    body.hasOwnProperty(Prisma.CarcasseScalarFieldEnum.premier_detenteur_prochain_detenteur_role_cache)
  ) {
    nextCarcasse.premier_detenteur_prochain_detenteur_role_cache =
      body.premier_detenteur_prochain_detenteur_role_cache || null;
  }
  if (
    isPremierDetenteur &&
    body.hasOwnProperty(Prisma.CarcasseScalarFieldEnum.premier_detenteur_prochain_detenteur_id_cache)
  ) {
    nextCarcasse.premier_detenteur_prochain_detenteur_id_cache =
      body.premier_detenteur_prochain_detenteur_id_cache || null;
  }
  // Une carcasse ajoutée par un intermédiaire (demande NEW_CARCASSE) reprend les choix du premier
  // détenteur d'une autre carcasse de la fiche dans le périmètre de l'intermédiaire : elle suit ainsi
  // la même transmission que les carcasses de sa branche, et pas celle d'une autre branche. Une
  // carcasse créée par l'examinateur n'a pas encore de choix du premier détenteur à reprendre.
  if (isJustCreated && !canWriteOwnership && !isPremierDetenteur && scope.carcasseAccessWhere) {
    const carcasseSoeur = await prisma.carcasse.findFirst({
      where: {
        AND: [
          {
            fei_numero,
            deleted_at: null,
            NOT: { zacharie_carcasse_id },
            // une autre carcasse ajoutée dans le même lot n'a pas encore ces choix
            premier_detenteur_prochain_detenteur_id_cache: { not: null },
          },
          scope.carcasseAccessWhere,
        ],
      },
      orderBy: { created_at: 'asc' },
      select: {
        premier_detenteur_depot_entity_id: true,
        premier_detenteur_depot_entity_name_cache: true,
        premier_detenteur_depot_type: true,
        premier_detenteur_depot_ccg_at: true,
        premier_detenteur_transport_type: true,
        premier_detenteur_transport_date: true,
        premier_detenteur_prochain_detenteur_role_cache: true,
        premier_detenteur_prochain_detenteur_id_cache: true,
      },
    });
    if (carcasseSoeur) Object.assign(nextCarcasse, carcasseSoeur);
  }
  if (body.hasOwnProperty(Prisma.CarcasseScalarFieldEnum.premier_detenteur_offline)) {
    // Même règle que la fiche (`sync-fei`) : membre de l'asso désignée premier détenteur compris.
    nextCarcasse.premier_detenteur_offline = canWriteApprobationExaminateur
      ? body[Prisma.CarcasseScalarFieldEnum.premier_detenteur_offline]
      : existingFei.premier_detenteur_offline;
  }
  if (body.hasOwnProperty(Prisma.CarcasseScalarFieldEnum.premier_detenteur_user_id)) {
    const value = body[Prisma.CarcasseScalarFieldEnum.premier_detenteur_user_id];
    nextCarcasse.premier_detenteur_user_id =
      canWriteOwnership &&
      (await isAllowedPremierDetenteurUserId(
        value,
        [existingFei.premier_detenteur_user_id, existingCarcasse.premier_detenteur_user_id],
        user
      ))
        ? value
        : existingFei.premier_detenteur_user_id;
  }
  if (body.hasOwnProperty(Prisma.CarcasseScalarFieldEnum.premier_detenteur_entity_id)) {
    nextCarcasse.premier_detenteur_entity_id = canWriteOwnership
      ? body[Prisma.CarcasseScalarFieldEnum.premier_detenteur_entity_id]
      : existingFei.premier_detenteur_entity_id;
  }
  if (body.hasOwnProperty(Prisma.CarcasseScalarFieldEnum.premier_detenteur_name_cache)) {
    nextCarcasse.premier_detenteur_name_cache = canWriteOwnership
      ? body[Prisma.CarcasseScalarFieldEnum.premier_detenteur_name_cache]
      : existingFei.premier_detenteur_name_cache;
  }
  if (canWriteTransmission && body.hasOwnProperty(Prisma.CarcasseScalarFieldEnum.intermediaire_closed_at)) {
    nextCarcasse.intermediaire_closed_at = body[Prisma.CarcasseScalarFieldEnum.intermediaire_closed_at];
  }
  if (
    canWriteTransmission &&
    body.hasOwnProperty(Prisma.CarcasseScalarFieldEnum.intermediaire_closed_by_user_id)
  ) {
    nextCarcasse.intermediaire_closed_by_user_id = actorUserId(
      Prisma.CarcasseScalarFieldEnum.intermediaire_closed_by_user_id
    );
  }
  if (
    canWriteTransmission &&
    isAllowedActorEntityId(Prisma.CarcasseScalarFieldEnum.intermediaire_closed_by_entity_id) &&
    body.hasOwnProperty(Prisma.CarcasseScalarFieldEnum.intermediaire_closed_by_entity_id)
  ) {
    nextCarcasse.intermediaire_closed_by_entity_id =
      body[Prisma.CarcasseScalarFieldEnum.intermediaire_closed_by_entity_id];
  }
  if (
    canWriteTransmission &&
    body.hasOwnProperty(Prisma.CarcasseScalarFieldEnum.latest_intermediaire_user_id)
  ) {
    nextCarcasse.latest_intermediaire_user_id = actorUserId(
      Prisma.CarcasseScalarFieldEnum.latest_intermediaire_user_id
    );
  }
  if (
    canWriteTransmission &&
    isAllowedActorEntityId(Prisma.CarcasseScalarFieldEnum.latest_intermediaire_entity_id) &&
    body.hasOwnProperty(Prisma.CarcasseScalarFieldEnum.latest_intermediaire_entity_id)
  ) {
    nextCarcasse.latest_intermediaire_entity_id =
      body[Prisma.CarcasseScalarFieldEnum.latest_intermediaire_entity_id];
  }
  if (
    canWriteTransmission &&
    body.hasOwnProperty(Prisma.CarcasseScalarFieldEnum.latest_intermediaire_name_cache)
  ) {
    nextCarcasse.latest_intermediaire_name_cache =
      body[Prisma.CarcasseScalarFieldEnum.latest_intermediaire_name_cache];
  }
  // L'assignation au SVI ouvre l'acceptation automatique à J+10 : elle n'est écrite que par l'ETG
  // détenteur en cours, par le SVI, ou recopiée d'une carcasse sœur (voir `canWriteSviAssignment`).
  if (
    await canWriteSviAssignment({
      body,
      existingCarcasse,
      isJustCreated,
      canWriteTransmission,
      isSvi,
      user,
      entityIds: scope.entityIds,
    })
  ) {
    if (body.hasOwnProperty(Prisma.CarcasseScalarFieldEnum.svi_assigned_at)) {
      nextCarcasse.svi_assigned_at = await getSviAssignedAt(
        body[Prisma.CarcasseScalarFieldEnum.svi_assigned_at],
        existingCarcasse
      );
    }
    if (body.hasOwnProperty(Prisma.CarcasseScalarFieldEnum.svi_entity_id)) {
      nextCarcasse.svi_entity_id = body[Prisma.CarcasseScalarFieldEnum.svi_entity_id];
    }
  }
  if (canWriteTransmission && body.hasOwnProperty(Prisma.CarcasseScalarFieldEnum.current_owner_user_id)) {
    nextCarcasse.current_owner_user_id = body[Prisma.CarcasseScalarFieldEnum.current_owner_user_id];
  }
  if (
    canWriteTransmission &&
    body.hasOwnProperty(Prisma.CarcasseScalarFieldEnum.current_owner_user_name_cache)
  ) {
    nextCarcasse.current_owner_user_name_cache =
      body[Prisma.CarcasseScalarFieldEnum.current_owner_user_name_cache];
  }
  if (canWriteTransmission && body.hasOwnProperty(Prisma.CarcasseScalarFieldEnum.current_owner_entity_id)) {
    nextCarcasse.current_owner_entity_id = body[Prisma.CarcasseScalarFieldEnum.current_owner_entity_id];
  }
  if (
    canWriteTransmission &&
    body.hasOwnProperty(Prisma.CarcasseScalarFieldEnum.current_owner_entity_name_cache)
  ) {
    nextCarcasse.current_owner_entity_name_cache =
      body[Prisma.CarcasseScalarFieldEnum.current_owner_entity_name_cache];
  }
  if (canWriteTransmission && body.hasOwnProperty(Prisma.CarcasseScalarFieldEnum.current_owner_role)) {
    nextCarcasse.current_owner_role = body[Prisma.CarcasseScalarFieldEnum.current_owner_role];
  }
  if (
    canWriteTransmission &&
    body.hasOwnProperty(Prisma.CarcasseScalarFieldEnum.next_owner_wants_to_sous_traite)
  ) {
    nextCarcasse.next_owner_wants_to_sous_traite =
      body[Prisma.CarcasseScalarFieldEnum.next_owner_wants_to_sous_traite];
  }
  if (canWriteTransmission && body.hasOwnProperty(Prisma.CarcasseScalarFieldEnum.next_owner_sous_traite_at)) {
    nextCarcasse.next_owner_sous_traite_at = body[Prisma.CarcasseScalarFieldEnum.next_owner_sous_traite_at];
  }
  if (
    canWriteTransmission &&
    body.hasOwnProperty(Prisma.CarcasseScalarFieldEnum.next_owner_sous_traite_by_user_id)
  ) {
    nextCarcasse.next_owner_sous_traite_by_user_id = actorUserId(
      Prisma.CarcasseScalarFieldEnum.next_owner_sous_traite_by_user_id
    );
  }
  if (
    canWriteTransmission &&
    isAllowedActorEntityId(Prisma.CarcasseScalarFieldEnum.next_owner_sous_traite_by_entity_id) &&
    body.hasOwnProperty(Prisma.CarcasseScalarFieldEnum.next_owner_sous_traite_by_entity_id)
  ) {
    nextCarcasse.next_owner_sous_traite_by_entity_id =
      body[Prisma.CarcasseScalarFieldEnum.next_owner_sous_traite_by_entity_id];
  }
  if (canWriteTransmission && body.hasOwnProperty(Prisma.CarcasseScalarFieldEnum.next_owner_user_id)) {
    nextCarcasse.next_owner_user_id = body[Prisma.CarcasseScalarFieldEnum.next_owner_user_id];
  }
  if (
    canWriteTransmission &&
    body.hasOwnProperty(Prisma.CarcasseScalarFieldEnum.next_owner_user_name_cache)
  ) {
    nextCarcasse.next_owner_user_name_cache = body[Prisma.CarcasseScalarFieldEnum.next_owner_user_name_cache];
  }
  if (canWriteTransmission && body.hasOwnProperty(Prisma.CarcasseScalarFieldEnum.next_owner_entity_id)) {
    nextCarcasse.next_owner_entity_id = body[Prisma.CarcasseScalarFieldEnum.next_owner_entity_id];
  }
  if (
    canWriteTransmission &&
    body.hasOwnProperty(Prisma.CarcasseScalarFieldEnum.next_owner_entity_name_cache)
  ) {
    nextCarcasse.next_owner_entity_name_cache =
      body[Prisma.CarcasseScalarFieldEnum.next_owner_entity_name_cache];
  }
  if (canWriteTransmission && body.hasOwnProperty(Prisma.CarcasseScalarFieldEnum.next_owner_role)) {
    nextCarcasse.next_owner_role = body[Prisma.CarcasseScalarFieldEnum.next_owner_role];
  }
  if (canWriteTransmission && body.hasOwnProperty(Prisma.CarcasseScalarFieldEnum.prev_owner_user_id)) {
    nextCarcasse.prev_owner_user_id = body[Prisma.CarcasseScalarFieldEnum.prev_owner_user_id];
  }
  if (canWriteTransmission && body.hasOwnProperty(Prisma.CarcasseScalarFieldEnum.prev_owner_entity_id)) {
    nextCarcasse.prev_owner_entity_id = body[Prisma.CarcasseScalarFieldEnum.prev_owner_entity_id];
  }
  if (canWriteTransmission && body.hasOwnProperty(Prisma.CarcasseScalarFieldEnum.prev_owner_role)) {
    nextCarcasse.prev_owner_role = body[Prisma.CarcasseScalarFieldEnum.prev_owner_role];
  }
  if (
    canWriteTransmission &&
    body.hasOwnProperty(Prisma.CarcasseScalarFieldEnum.latest_intermediaire_signed_at)
  ) {
    nextCarcasse.latest_intermediaire_signed_at = body.latest_intermediaire_signed_at;
  }
  if (
    canWriteDecision &&
    body.hasOwnProperty(Prisma.CarcasseScalarFieldEnum.intermediaire_carcasse_manquante)
  ) {
    const nextValue = body[Prisma.CarcasseScalarFieldEnum.intermediaire_carcasse_manquante];
    nextCarcasse.intermediaire_carcasse_manquante = nextValue;
  }
  if (
    canWriteDecision &&
    body.hasOwnProperty(Prisma.CarcasseScalarFieldEnum.intermediaire_carcasse_refus_intermediaire_id)
  ) {
    nextCarcasse.intermediaire_carcasse_refus_intermediaire_id =
      body[Prisma.CarcasseScalarFieldEnum.intermediaire_carcasse_refus_intermediaire_id];
  }
  if (
    canWriteDecision &&
    body.hasOwnProperty(Prisma.CarcasseScalarFieldEnum.intermediaire_carcasse_refus_motif)
  ) {
    nextCarcasse.intermediaire_carcasse_refus_motif =
      body[Prisma.CarcasseScalarFieldEnum.intermediaire_carcasse_refus_motif];
  }
  // Le statut est recalculé par le client à chaque modification de carcasse, quel que soit le rôle
  // (un refus ETG passe la carcasse en REFUSE) : il ne peut pas être réservé au rôle SVI. Mais hors
  // SVI, il ne peut prendre que les statuts que le client calcule sans décision SVI.
  // Hors SVI, changer le statut revient à prendre une décision d'intermédiaire : réservé au détenteur
  // en cours, et sortir d'un refus ou d'un manque l'est à l'entité qui l'a déclaré.
  const nextStatus = body.svi_carcasse_status;
  const changesStatus = nextStatus !== undefined && nextStatus !== existingCarcasse.svi_carcasse_status;
  const leavesDecisionIntermediaire =
    changesStatus &&
    (existingCarcasse.svi_carcasse_status === CarcasseStatus.REFUS_ETG_COLLECTEUR ||
      existingCarcasse.svi_carcasse_status === CarcasseStatus.MANQUANTE_ETG_COLLECTEUR);
  const canWriteStatus =
    isSvi ||
    ((await canNonSviWriteStatus(existingCarcasse, nextStatus)) &&
      (!changesStatus || canWriteTransmission) &&
      (!leavesDecisionIntermediaire || (await canWriteDecisionIntermediaire())));
  if (canWriteStatus && body.hasOwnProperty(Prisma.CarcasseScalarFieldEnum.svi_carcasse_status)) {
    nextCarcasse.svi_carcasse_status = body[Prisma.CarcasseScalarFieldEnum.svi_carcasse_status];
  }
  if (canWriteStatus && body.hasOwnProperty(Prisma.CarcasseScalarFieldEnum.svi_carcasse_status_set_at)) {
    nextCarcasse.svi_carcasse_status_set_at = body[Prisma.CarcasseScalarFieldEnum.svi_carcasse_status_set_at];
  }

  if (user.roles.includes(UserRoles.SVI)) {
    if (body.hasOwnProperty(Prisma.CarcasseScalarFieldEnum.svi_user_id)) {
      nextCarcasse.svi_user_id = actorUserId(Prisma.CarcasseScalarFieldEnum.svi_user_id);
    }
    if (body.hasOwnProperty(Prisma.CarcasseScalarFieldEnum.svi_closed_at)) {
      nextCarcasse.svi_closed_at = body[Prisma.CarcasseScalarFieldEnum.svi_closed_at];
    }
    if (body.hasOwnProperty(Prisma.CarcasseScalarFieldEnum.svi_closed_by_user_id)) {
      nextCarcasse.svi_closed_by_user_id = actorUserId(Prisma.CarcasseScalarFieldEnum.svi_closed_by_user_id);
    }
    if (body.hasOwnProperty(Prisma.CarcasseScalarFieldEnum.svi_carcasse_commentaire)) {
      nextCarcasse.svi_carcasse_commentaire = body[Prisma.CarcasseScalarFieldEnum.svi_carcasse_commentaire];
    }
    if (body.hasOwnProperty(Prisma.CarcasseScalarFieldEnum.svi_ipm1_date)) {
      nextCarcasse.svi_ipm1_date = body[Prisma.CarcasseScalarFieldEnum.svi_ipm1_date];
    }
    if (body.hasOwnProperty(Prisma.CarcasseScalarFieldEnum.svi_ipm1_presentee_inspection)) {
      nextCarcasse.svi_ipm1_presentee_inspection =
        body[Prisma.CarcasseScalarFieldEnum.svi_ipm1_presentee_inspection];
    }
    if (body.hasOwnProperty(Prisma.CarcasseScalarFieldEnum.svi_ipm1_user_id)) {
      nextCarcasse.svi_ipm1_user_id = actorUserId(Prisma.CarcasseScalarFieldEnum.svi_ipm1_user_id);
    }
    if (body.hasOwnProperty(Prisma.CarcasseScalarFieldEnum.svi_ipm1_user_name_cache)) {
      nextCarcasse.svi_ipm1_user_name_cache = body[Prisma.CarcasseScalarFieldEnum.svi_ipm1_user_name_cache];
    }
    if (body.hasOwnProperty(Prisma.CarcasseScalarFieldEnum.svi_ipm1_protocole)) {
      nextCarcasse.svi_ipm1_protocole = body[Prisma.CarcasseScalarFieldEnum.svi_ipm1_protocole];
    }
    if (body.hasOwnProperty(Prisma.CarcasseScalarFieldEnum.svi_ipm1_pieces)) {
      nextCarcasse.svi_ipm1_pieces = body[Prisma.CarcasseScalarFieldEnum.svi_ipm1_pieces];
    }
    if (body.hasOwnProperty(Prisma.CarcasseScalarFieldEnum.svi_ipm1_lesions_ou_motifs)) {
      nextCarcasse.svi_ipm1_lesions_ou_motifs =
        body[Prisma.CarcasseScalarFieldEnum.svi_ipm1_lesions_ou_motifs];
    }
    if (body.hasOwnProperty(Prisma.CarcasseScalarFieldEnum.svi_ipm1_nombre_animaux)) {
      nextCarcasse.svi_ipm1_nombre_animaux = body[Prisma.CarcasseScalarFieldEnum.svi_ipm1_nombre_animaux];
    }
    if (body.hasOwnProperty(Prisma.CarcasseScalarFieldEnum.svi_ipm1_commentaire)) {
      nextCarcasse.svi_ipm1_commentaire = body[Prisma.CarcasseScalarFieldEnum.svi_ipm1_commentaire];
    }
    if (body.hasOwnProperty(Prisma.CarcasseScalarFieldEnum.svi_ipm1_decision)) {
      const nextDecision = body[Prisma.CarcasseScalarFieldEnum.svi_ipm1_decision];
      // Un sanglier n'est accepté qu'avec un résultat de recherche de trichine négatif (cf doc/trichine.md §9)
      const espece = nextCarcasse.espece ?? existingCarcasse.espece;
      if (
        TRICHINE_FEATURE_ENABLED &&
        nextDecision === IPM1Decision.ACCEPTE &&
        existingCarcasse.svi_ipm1_decision !== IPM1Decision.ACCEPTE &&
        espece === TRICHINE_ESPECE_CONCERNEE
      ) {
        if (!(await carcasseHasResultatTrichineNegatif(zacharie_carcasse_id))) {
          throw new Error(
            "Recherche de trichine obligatoire avant acceptation : aucun résultat négatif n'est associé à cette carcasse de sanglier"
          );
        }
      }
      nextCarcasse.svi_ipm1_decision = nextDecision;
    }
    if (body.hasOwnProperty(Prisma.CarcasseScalarFieldEnum.svi_ipm1_duree_consigne)) {
      nextCarcasse.svi_ipm1_duree_consigne = body[Prisma.CarcasseScalarFieldEnum.svi_ipm1_duree_consigne];
    }
    if (body.hasOwnProperty(Prisma.CarcasseScalarFieldEnum.svi_ipm1_poids_consigne)) {
      nextCarcasse.svi_ipm1_poids_consigne = body[Prisma.CarcasseScalarFieldEnum.svi_ipm1_poids_consigne];
    }
    if (body.hasOwnProperty(Prisma.CarcasseScalarFieldEnum.svi_ipm1_poids_type)) {
      nextCarcasse.svi_ipm1_poids_type = body[Prisma.CarcasseScalarFieldEnum.svi_ipm1_poids_type];
    }
    if (body.hasOwnProperty(Prisma.CarcasseScalarFieldEnum.svi_ipm1_signed_at)) {
      nextCarcasse.svi_ipm1_signed_at = body[Prisma.CarcasseScalarFieldEnum.svi_ipm1_signed_at];
    }
    if (body.hasOwnProperty(Prisma.CarcasseScalarFieldEnum.svi_ipm2_date)) {
      nextCarcasse.svi_ipm2_date = body[Prisma.CarcasseScalarFieldEnum.svi_ipm2_date];
    }
    if (body.hasOwnProperty(Prisma.CarcasseScalarFieldEnum.svi_ipm2_presentee_inspection)) {
      nextCarcasse.svi_ipm2_presentee_inspection =
        body[Prisma.CarcasseScalarFieldEnum.svi_ipm2_presentee_inspection];
    }
    if (body.hasOwnProperty(Prisma.CarcasseScalarFieldEnum.svi_ipm2_user_id)) {
      nextCarcasse.svi_ipm2_user_id = actorUserId(Prisma.CarcasseScalarFieldEnum.svi_ipm2_user_id);
    }
    if (body.hasOwnProperty(Prisma.CarcasseScalarFieldEnum.svi_ipm2_user_name_cache)) {
      nextCarcasse.svi_ipm2_user_name_cache = body[Prisma.CarcasseScalarFieldEnum.svi_ipm2_user_name_cache];
    }
    if (body.hasOwnProperty(Prisma.CarcasseScalarFieldEnum.svi_ipm2_protocole)) {
      nextCarcasse.svi_ipm2_protocole = body[Prisma.CarcasseScalarFieldEnum.svi_ipm2_protocole];
    }
    if (body.hasOwnProperty(Prisma.CarcasseScalarFieldEnum.svi_ipm2_pieces)) {
      nextCarcasse.svi_ipm2_pieces = body[Prisma.CarcasseScalarFieldEnum.svi_ipm2_pieces];
    }
    if (body.hasOwnProperty(Prisma.CarcasseScalarFieldEnum.svi_ipm2_lesions_ou_motifs)) {
      nextCarcasse.svi_ipm2_lesions_ou_motifs =
        body[Prisma.CarcasseScalarFieldEnum.svi_ipm2_lesions_ou_motifs];
    }
    if (body.hasOwnProperty(Prisma.CarcasseScalarFieldEnum.svi_ipm2_nombre_animaux)) {
      nextCarcasse.svi_ipm2_nombre_animaux = body[Prisma.CarcasseScalarFieldEnum.svi_ipm2_nombre_animaux];
    }
    if (body.hasOwnProperty(Prisma.CarcasseScalarFieldEnum.svi_ipm2_commentaire)) {
      nextCarcasse.svi_ipm2_commentaire = body[Prisma.CarcasseScalarFieldEnum.svi_ipm2_commentaire];
    }
    if (body.hasOwnProperty(Prisma.CarcasseScalarFieldEnum.svi_ipm2_decision)) {
      nextCarcasse.svi_ipm2_decision = body[Prisma.CarcasseScalarFieldEnum.svi_ipm2_decision];
    }
    if (body.hasOwnProperty(Prisma.CarcasseScalarFieldEnum.svi_ipm2_traitement_assainissant)) {
      nextCarcasse.svi_ipm2_traitement_assainissant =
        body[Prisma.CarcasseScalarFieldEnum.svi_ipm2_traitement_assainissant];
    }
    if (body.hasOwnProperty(Prisma.CarcasseScalarFieldEnum.svi_ipm2_traitement_assainissant_cuisson_temps)) {
      nextCarcasse.svi_ipm2_traitement_assainissant_cuisson_temps =
        body[Prisma.CarcasseScalarFieldEnum.svi_ipm2_traitement_assainissant_cuisson_temps];
    }
    if (body.hasOwnProperty(Prisma.CarcasseScalarFieldEnum.svi_ipm2_traitement_assainissant_cuisson_temp)) {
      nextCarcasse.svi_ipm2_traitement_assainissant_cuisson_temp =
        body[Prisma.CarcasseScalarFieldEnum.svi_ipm2_traitement_assainissant_cuisson_temp];
    }
    if (
      body.hasOwnProperty(Prisma.CarcasseScalarFieldEnum.svi_ipm2_traitement_assainissant_congelation_temps)
    ) {
      nextCarcasse.svi_ipm2_traitement_assainissant_congelation_temps =
        body[Prisma.CarcasseScalarFieldEnum.svi_ipm2_traitement_assainissant_congelation_temps];
    }
    if (
      body.hasOwnProperty(Prisma.CarcasseScalarFieldEnum.svi_ipm2_traitement_assainissant_congelation_temp)
    ) {
      nextCarcasse.svi_ipm2_traitement_assainissant_congelation_temp =
        body[Prisma.CarcasseScalarFieldEnum.svi_ipm2_traitement_assainissant_congelation_temp];
    }
    if (body.hasOwnProperty(Prisma.CarcasseScalarFieldEnum.svi_ipm2_traitement_assainissant_type)) {
      nextCarcasse.svi_ipm2_traitement_assainissant_type =
        body[Prisma.CarcasseScalarFieldEnum.svi_ipm2_traitement_assainissant_type];
    }
    if (body.hasOwnProperty(Prisma.CarcasseScalarFieldEnum.svi_ipm2_traitement_assainissant_paramètres)) {
      nextCarcasse.svi_ipm2_traitement_assainissant_paramètres =
        body[Prisma.CarcasseScalarFieldEnum.svi_ipm2_traitement_assainissant_paramètres];
    }
    if (body.hasOwnProperty(Prisma.CarcasseScalarFieldEnum.svi_ipm2_traitement_assainissant_etablissement)) {
      nextCarcasse.svi_ipm2_traitement_assainissant_etablissement =
        body[Prisma.CarcasseScalarFieldEnum.svi_ipm2_traitement_assainissant_etablissement];
    }
    if (body.hasOwnProperty(Prisma.CarcasseScalarFieldEnum.svi_ipm2_traitement_assainissant_poids)) {
      nextCarcasse.svi_ipm2_traitement_assainissant_poids =
        body[Prisma.CarcasseScalarFieldEnum.svi_ipm2_traitement_assainissant_poids];
    }
    if (body.hasOwnProperty(Prisma.CarcasseScalarFieldEnum.svi_ipm2_poids_saisie)) {
      nextCarcasse.svi_ipm2_poids_saisie = body[Prisma.CarcasseScalarFieldEnum.svi_ipm2_poids_saisie];
    }
    if (body.hasOwnProperty(Prisma.CarcasseScalarFieldEnum.svi_ipm2_poids_type)) {
      nextCarcasse.svi_ipm2_poids_type = body[Prisma.CarcasseScalarFieldEnum.svi_ipm2_poids_type];
    }
    if (body.hasOwnProperty(Prisma.CarcasseScalarFieldEnum.svi_ipm2_signed_at)) {
      nextCarcasse.svi_ipm2_signed_at = body[Prisma.CarcasseScalarFieldEnum.svi_ipm2_signed_at];
    }
  }

  const updatedCarcasse = await prisma.carcasse.update({
    where: {
      zacharie_carcasse_id: existingCarcasse.zacharie_carcasse_id,
    },
    data: { ...nextCarcasse, ...nextVersion(user.id) },
  });

  // L'utilisateur peut désormais transmettre à ce destinataire : seulement s'il vient de le choisir
  // (valeur changée, écriture acceptée). Un client qui renvoie la carcasse telle qu'il l'a reçue
  // porte le destinataire choisi par un autre acteur.
  const nextOwnerEntityId = nextCarcasse.next_owner_entity_id as string | null | undefined;
  if (nextOwnerEntityId && nextOwnerEntityId !== existingCarcasse.next_owner_entity_id) {
    await ensureCanTransmitRelation(user, nextOwnerEntityId, opts.ensuredRelations);
  }

  return { savedCarcasse: updatedCarcasse, existingCarcasse, isDeleted: false };
}

// En sync de masse, les carcasses transmises au même destinataire sont traitées en parallèle : la
// promesse est gardée par entité pour ne créer la relation qu'une fois, sans doublon concurrent.
// La carcasse est déjà écrite : un échec ici est remonté à Sentry sans faire échouer le sync.
function ensureCanTransmitRelation(
  user: User,
  entityId: string,
  ensuredRelations?: Map<string, Promise<void>>
): Promise<void> {
  const pending = ensuredRelations?.get(entityId);
  if (pending) return pending;
  const promise = (async () => {
    const relation: Prisma.EntityAndUserRelationsUncheckedCreateInput = {
      entity_id: entityId,
      owner_id: user.id,
      relation: EntityRelationType.CAN_TRANSMIT_CARCASSES_TO_ENTITY,
      deleted_at: null,
    };
    try {
      const existingRelation = await prisma.entityAndUserRelations.findFirst({ where: relation });
      if (!existingRelation) {
        await prisma.entityAndUserRelations.create({
          data: { ...relation, status: EntityRelationStatus.MEMBER },
        });
      }
    } catch (error) {
      capture(error as Error, { extra: { entityId, userId: user.id, context: 'ensure_relation' }, user });
    }
  })();
  ensuredRelations?.set(entityId, promise);
  return promise;
}

type DesignatedEntityField =
  | typeof Prisma.CarcasseScalarFieldEnum.next_owner_entity_id
  | typeof Prisma.CarcasseScalarFieldEnum.current_owner_entity_id
  | typeof Prisma.CarcasseScalarFieldEnum.prev_owner_entity_id
  | typeof Prisma.CarcasseScalarFieldEnum.svi_entity_id
  | typeof Prisma.CarcasseScalarFieldEnum.premier_detenteur_entity_id
  | typeof Prisma.CarcasseScalarFieldEnum.premier_detenteur_depot_entity_id
  | typeof Prisma.CarcasseScalarFieldEnum.premier_detenteur_prochain_detenteur_id_cache;

// Seules les valeurs qui changent sont vérifiées, et une entité déjà portée par la carcasse ou la
// fiche enregistrées (la fiche est synchronisée avant ses carcasses) est acceptée sans requête.
async function assertCanDesignateEntities(
  body: Prisma.CarcasseUncheckedCreateInput,
  existingCarcasse: Carcasse,
  existingFei: Fei,
  fields: Array<DesignatedEntityField>,
  user: User
) {
  const knownOnCarcasse = new Set(
    [
      existingCarcasse.current_owner_entity_id,
      existingCarcasse.next_owner_entity_id,
      existingCarcasse.prev_owner_entity_id,
      existingCarcasse.svi_entity_id,
      existingCarcasse.premier_detenteur_entity_id,
      existingCarcasse.premier_detenteur_depot_entity_id,
      existingCarcasse.premier_detenteur_prochain_detenteur_id_cache,
      existingCarcasse.latest_intermediaire_entity_id,
      existingFei.premier_detenteur_entity_id,
    ].filter(Boolean)
  );
  const newEntityIds = fields
    .filter((field) => body.hasOwnProperty(field))
    .map((field) => body[field] as string | null | undefined)
    .filter((entityId): entityId is string => !!entityId && !knownOnCarcasse.has(entityId));
  await assertCanDesignateEntityIds(newEntityIds, existingCarcasse.fei_numero, user);
}

// L'auteur d'une carcasse ajoutée en aval l'annule avec sa demande NEW_CARCASSE encore en attente
// (les carcasses sont synchronisées avant les demandes : l'annulation de la demande arrive après).
// Une carcasse créée et annulée avant sa première synchro n'a pas encore de demande côté serveur.
async function canCreatorCancelCarcasse(carcasse: Carcasse, isJustCreated: boolean, user: User) {
  if (isCarcasseFrozenBySvi(carcasse)) return false;
  if (isJustCreated) return true;
  const pendingRequests = await prisma.carcasseModificationRequest.count({
    where: {
      zacharie_carcasse_id: carcasse.zacharie_carcasse_id,
      type: CarcasseModificationRequestType.NEW_CARCASSE,
      status: CarcasseModificationRequestStatus.PENDING,
      requested_by_user_id: user.id,
      deleted_at: null,
    },
  });
  return pendingRequests > 0;
}

// Délai maximal toléré entre une assignation faite hors ligne et sa réception par le serveur.
const SVI_ASSIGNED_AT_MAX_DELAY_HOURS = 48;

// La date d'assignation ouvre l'acceptation automatique à J+10 : une date antidatée permettrait
// d'accepter la carcasse sans inspection. On garde la date du client (toutes les carcasses d'une
// transmission partagent la même) si elle est récente, ou si c'est déjà celle de la carcasse ou
// d'une autre carcasse de la fiche (carcasse manquante ajoutée après l'assignation). Sinon, c'est
// la date du serveur.
async function getSviAssignedAt(
  value: Prisma.CarcasseUncheckedCreateInput['svi_assigned_at'],
  existingCarcasse: Carcasse
): Promise<Prisma.CarcasseUncheckedCreateInput['svi_assigned_at']> {
  if (!value) return null;
  const assignedAt = dayjs(value);
  if (!assignedAt.isValid()) return new Date();
  if (dayjs().diff(assignedAt, 'hour', true) <= SVI_ASSIGNED_AT_MAX_DELAY_HOURS) return value;
  if (existingCarcasse.svi_assigned_at && assignedAt.isSame(existingCarcasse.svi_assigned_at)) return value;
  const carcasseSoeur = await prisma.carcasse.findFirst({
    where: {
      fei_numero: existingCarcasse.fei_numero,
      svi_assigned_at: assignedAt.toDate(),
      deleted_at: null,
    },
    select: { zacharie_carcasse_id: true },
  });
  return carcasseSoeur ? value : new Date();
}

const NON_SVI_STATUSES: Array<CarcasseStatus> = [
  CarcasseStatus.SANS_DECISION,
  CarcasseStatus.MANQUANTE_ETG_COLLECTEUR,
  CarcasseStatus.REFUS_ETG_COLLECTEUR,
];

// Statuts qu'un non-SVI peut écrire, d'après `updateCarcasseStatus` côté client.
async function canNonSviWriteStatus(
  existing: Carcasse,
  next: CarcasseStatus | null | undefined
): Promise<boolean> {
  if (next === undefined || next === existing.svi_carcasse_status) return true;
  const isSviInspected = !!existing.svi_ipm1_date || !!existing.svi_ipm2_date;
  // Un manque ou un refus de l'intermédiaire passe avant une acceptation automatique : le client
  // les calcule en priorité.
  if (
    existing.svi_carcasse_status === CarcasseStatus.ACCEPTE &&
    !isSviInspected &&
    (next === CarcasseStatus.MANQUANTE_ETG_COLLECTEUR || next === CarcasseStatus.REFUS_ETG_COLLECTEUR)
  ) {
    return true;
  }
  // Une décision du SVI ne peut être réécrite que par le SVI.
  if (existing.svi_carcasse_status && !NON_SVI_STATUSES.includes(existing.svi_carcasse_status)) return false;
  if (next && NON_SVI_STATUSES.includes(next)) return true;
  // Acceptation automatique : 10 jours après l'assignation au SVI, sans inspection, pour une carcasse
  // prise en charge par un ETG et assignée à une entité SVI (même règle que le cron).
  if (
    next !== CarcasseStatus.ACCEPTE ||
    isSviInspected ||
    !existing.svi_assigned_at ||
    dayjs().diff(dayjs(existing.svi_assigned_at), 'day') < 10
  ) {
    return false;
  }
  const acceptable = await prisma.carcasse.count({
    where: { zacharie_carcasse_id: existing.zacharie_carcasse_id, ...carcasseAcceptableAutomatiquementWhere },
  });
  return acceptable > 0;
}

// Qui écrit `svi_assigned_at` / `svi_entity_id` :
// - le SVI ;
// - l'ETG détenteur en cours, une fois l'écriture faite : hors ligne, la prise en charge et
//   l'assignation au SVI arrivent dans le même envoi ;
// - l'auteur d'une carcasse manquante ajoutée après l'assignation, qui recopie celle d'une carcasse
//   sœur de la fiche.
// Une nouvelle entité assignée doit être de type SVI. Hors de ces cas, la valeur du corps est ignorée
// (le client renvoie toujours la carcasse entière).
async function canWriteSviAssignment({
  body,
  existingCarcasse,
  isJustCreated,
  canWriteTransmission,
  isSvi,
  user,
  entityIds,
}: {
  body: Prisma.CarcasseUncheckedCreateInput;
  existingCarcasse: Carcasse;
  isJustCreated: boolean;
  canWriteTransmission: boolean;
  isSvi: boolean;
  user: User;
  entityIds: Array<string>;
}): Promise<boolean> {
  const hasAssignedAt = body.hasOwnProperty(Prisma.CarcasseScalarFieldEnum.svi_assigned_at);
  const hasEntityId = body.hasOwnProperty(Prisma.CarcasseScalarFieldEnum.svi_entity_id);
  if (!hasAssignedAt && !hasEntityId) return false;
  const nextAssignedAt = hasAssignedAt ? body.svi_assigned_at : existingCarcasse.svi_assigned_at;
  const nextEntityId = hasEntityId ? body.svi_entity_id : existingCarcasse.svi_entity_id;
  const changesAssignedAt =
    (nextAssignedAt ? dayjs(nextAssignedAt).valueOf() : null) !==
    (existingCarcasse.svi_assigned_at ? dayjs(existingCarcasse.svi_assigned_at).valueOf() : null);
  const changesEntityId = (nextEntityId ?? null) !== (existingCarcasse.svi_entity_id ?? null);
  // Renvoyer l'assignation déjà enregistrée ne change rien : on la réécrit telle quelle.
  if (!changesAssignedAt && !changesEntityId) return true;

  if (changesEntityId && nextEntityId) {
    const entity = await prisma.entity.findUnique({ where: { id: nextEntityId }, select: { type: true } });
    if (entity?.type !== EntityTypes.SVI) return false;
  }

  if (isSvi) return true;

  if (canWriteTransmission && user.roles.includes(UserRoles.ETG)) {
    const ownerRole = body.hasOwnProperty(Prisma.CarcasseScalarFieldEnum.current_owner_role)
      ? body.current_owner_role
      : existingCarcasse.current_owner_role;
    const ownerEntityId = body.hasOwnProperty(Prisma.CarcasseScalarFieldEnum.current_owner_entity_id)
      ? body.current_owner_entity_id
      : existingCarcasse.current_owner_entity_id;
    if (ownerRole === FeiOwnerRole.ETG && !!ownerEntityId && entityIds.includes(ownerEntityId)) return true;
  }

  if (isJustCreated && nextAssignedAt && nextEntityId && dayjs(nextAssignedAt).isValid()) {
    const carcasseSoeur = await prisma.carcasse.findFirst({
      where: {
        fei_numero: existingCarcasse.fei_numero,
        NOT: { zacharie_carcasse_id: existingCarcasse.zacharie_carcasse_id },
        deleted_at: null,
        svi_entity_id: nextEntityId,
        svi_assigned_at: dayjs(nextAssignedAt).toDate(),
      },
      select: { zacharie_carcasse_id: true },
    });
    return !!carcasseSoeur;
  }

  return false;
}
