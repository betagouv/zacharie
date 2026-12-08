import {
  ApiKey,
  ApiKeyApprovalByUserOrEntity,
  ApiKeyApprovalStatus,
  ApiKeyLogAction,
  ApiKeyScope,
  Entity,
  Prisma,
  User,
} from '@prisma/client';
import prisma from '~/prisma';
import { IS_DEV_OR_TEST } from '~/config';
import { carcasseForApiSelect, CarcasseGetForApi } from '~/types/carcasse';
import { feiForApiSelect, FeiGetForApi } from '~/types/fei';
import { RequestWithApiKey } from '~/types/request';
import { getCarcasseAccessWhereForApiUser } from '~/utils/carcasse-access';
import express from 'express';
import crypto from 'crypto';
import dayjs from 'dayjs';

function formatUserName(user?: { prenom: string | null; nom_de_famille: string | null } | null): string {
  if (!user) return '';
  return `${user.prenom ?? ''} ${user.nom_de_famille ?? ''}`.trim();
}

// L'ownership (dépôt/transport, intermédiaire, SVI, clôture) est désormais porté PAR CARCASSE.
// La carcasse est donc la ressource self-contained de l'API : on ne s'appuie sur la FEI que pour
// les noms d'examinateur / premier détenteur (relations).
export function mapCarcasseForApi(carcasse: CarcasseGetForApi, fei: FeiGetForApi) {
  if (!carcasse) {
    return null;
  }
  return {
    numero_bracelet: carcasse.numero_bracelet,
    fei_numero: carcasse.fei_numero,
    espece: carcasse.espece,
    type: carcasse.type,
    nombre_d_animaux: carcasse.nombre_d_animaux,
    heure_mise_a_mort: carcasse.heure_mise_a_mort,
    heure_evisceration: carcasse.heure_evisceration,
    examinateur_name: formatUserName(fei?.FeiExaminateurInitialUser),
    examinateur_carcasse_sans_anomalie: carcasse.examinateur_carcasse_sans_anomalie,
    examinateur_anomalies_carcasse: carcasse.examinateur_anomalies_carcasse,
    examinateur_anomalies_abats: carcasse.examinateur_anomalies_abats,
    examinateur_commentaire: carcasse.examinateur_commentaire,
    examinateur_signed_at: carcasse.examinateur_signed_at,
    premier_detenteur_name: fei?.FeiPremierDetenteurEntity
      ? fei.FeiPremierDetenteurEntity.raison_sociale
      : formatUserName(fei?.FeiPremierDetenteurUser),
    premier_detenteur_depot_type: carcasse.premier_detenteur_depot_type,
    premier_detenteur_depot_ccg_at: carcasse.premier_detenteur_depot_ccg_at,
    premier_detenteur_transport_type: carcasse.premier_detenteur_transport_type,
    premier_detenteur_transport_date: carcasse.premier_detenteur_transport_date,
    premier_detenteur_prochain_detenteur_role_cache: carcasse.premier_detenteur_prochain_detenteur_role_cache,
    latest_intermediaire_carcasse_refus_motif: carcasse.intermediaire_carcasse_refus_motif,
    latest_intermediaire_carcasse_manquante: carcasse.intermediaire_carcasse_manquante,
    latest_intermediaire_decision_at: carcasse.latest_intermediaire_signed_at,
    latest_intermediaire_prise_en_charge_at: carcasse.latest_intermediaire_signed_at,
    svi_assigned_at: carcasse.svi_assigned_at,
    carcasse_status: carcasse.svi_carcasse_status,
    carcasse_status_set_at: carcasse.svi_carcasse_status_set_at,
    svi_ipm1_date: carcasse.svi_ipm1_date,
    svi_ipm1_presentee_inspection: carcasse.svi_ipm1_presentee_inspection,
    svi_ipm1_protocole: carcasse.svi_ipm1_protocole,
    svi_ipm1_pieces: carcasse.svi_ipm1_pieces,
    svi_ipm1_lesions_ou_motifs: carcasse.svi_ipm1_lesions_ou_motifs,
    svi_ipm1_nombre_animaux: carcasse.svi_ipm1_nombre_animaux,
    svi_ipm1_commentaire: carcasse.svi_ipm1_commentaire,
    svi_ipm1_decision: carcasse.svi_ipm1_decision,
    svi_ipm1_duree_consigne: carcasse.svi_ipm1_duree_consigne,
    svi_ipm1_poids_consigne: carcasse.svi_ipm1_poids_consigne,
    svi_ipm1_poids_type: carcasse.svi_ipm1_poids_type,
    svi_ipm1_signed_at: carcasse.svi_ipm1_signed_at,
    svi_ipm2_date: carcasse.svi_ipm2_date,
    svi_ipm2_presentee_inspection: carcasse.svi_ipm2_presentee_inspection,
    svi_ipm2_protocole: carcasse.svi_ipm2_protocole,
    svi_ipm2_pieces: carcasse.svi_ipm2_pieces,
    svi_ipm2_lesions_ou_motifs: carcasse.svi_ipm2_lesions_ou_motifs,
    svi_ipm2_nombre_animaux: carcasse.svi_ipm2_nombre_animaux,
    svi_ipm2_commentaire: carcasse.svi_ipm2_commentaire,
    svi_ipm2_decision: carcasse.svi_ipm2_decision,
    svi_ipm2_traitement_assainissant: carcasse.svi_ipm2_traitement_assainissant,
    svi_ipm2_traitement_assainissant_cuisson_temps: carcasse.svi_ipm2_traitement_assainissant_cuisson_temps,
    svi_ipm2_traitement_assainissant_cuisson_temp: carcasse.svi_ipm2_traitement_assainissant_cuisson_temp,
    svi_ipm2_traitement_assainissant_congelation_temps:
      carcasse.svi_ipm2_traitement_assainissant_congelation_temps,
    svi_ipm2_traitement_assainissant_congelation_temp:
      carcasse.svi_ipm2_traitement_assainissant_congelation_temp,
    svi_ipm2_traitement_assainissant_type: carcasse.svi_ipm2_traitement_assainissant_type,
    svi_ipm2_traitement_assainissant_paramètres: carcasse.svi_ipm2_traitement_assainissant_paramètres,
    svi_ipm2_traitement_assainissant_etablissement: carcasse.svi_ipm2_traitement_assainissant_etablissement,
    svi_ipm2_traitement_assainissant_poids: carcasse.svi_ipm2_traitement_assainissant_poids,
    svi_ipm2_poids_saisie: carcasse.svi_ipm2_poids_saisie,
    svi_ipm2_poids_type: carcasse.svi_ipm2_poids_type,
    svi_ipm2_signed_at: carcasse.svi_ipm2_signed_at,
    created_at: carcasse.created_at,
    updated_at: carcasse.updated_at,
    fei_date_mise_a_mort: fei?.date_mise_a_mort ? dayjs(fei.date_mise_a_mort).format('YYYY-MM-DD') : null,
    fei_commune_mise_a_mort: fei?.commune_mise_a_mort ?? null,
    fei_heure_mise_a_mort_premiere_carcasse: fei?.heure_mise_a_mort_premiere_carcasse ?? null,
    fei_heure_evisceration_derniere_carcasse: fei?.heure_evisceration_derniere_carcasse ?? null,
    fei_examinateur_initial_approbation_mise_sur_le_marche:
      fei?.examinateur_initial_approbation_mise_sur_le_marche ?? null,
    fei_examinateur_initial_date_approbation_mise_sur_le_marche:
      fei?.examinateur_initial_date_approbation_mise_sur_le_marche ?? null,
    automatic_closed_at: carcasse.svi_automatic_closed_at,
    intermediaire_closed_at: carcasse.intermediaire_closed_at,
    svi_closed_at: carcasse.svi_closed_at,
  };
}

// En-tête de la FEI + ses carcasses. Le détail d'ownership (dépôt/transport, intermédiaire, SVI,
// clôture) vit sur chaque carcasse (cf mapCarcasseForApi), car il diffère potentiellement d'une
// carcasse à l'autre depuis le passage à l'ownership par carcasse.
export function mapFeiForApi(fei: FeiGetForApi, carcasses: CarcasseGetForApi[]) {
  if (!fei) {
    return null;
  }
  return {
    numero: fei.numero,
    creation_context: fei.creation_context,
    date_mise_a_mort: fei.date_mise_a_mort ? dayjs(fei.date_mise_a_mort).format('YYYY-MM-DD') : null,
    commune_mise_a_mort: fei.commune_mise_a_mort,
    heure_mise_a_mort_premiere_carcasse: fei.heure_mise_a_mort_premiere_carcasse,
    heure_evisceration_derniere_carcasse: fei.heure_evisceration_derniere_carcasse,
    examinateur_initial_name: formatUserName(fei.FeiExaminateurInitialUser),
    examinateur_initial_approbation_mise_sur_le_marche:
      fei.examinateur_initial_approbation_mise_sur_le_marche,
    examinateur_initial_date_approbation_mise_sur_le_marche:
      fei.examinateur_initial_date_approbation_mise_sur_le_marche,
    premier_detenteur_name: fei.FeiPremierDetenteurEntity
      ? fei.FeiPremierDetenteurEntity.raison_sociale
      : formatUserName(fei.FeiPremierDetenteurUser),
    created_at: fei.created_at,
    updated_at: fei.updated_at,
    deleted_at: fei.deleted_at,
    carcasses: carcasses.map((carcasse) => mapCarcasseForApi(carcasse, fei)),
  };
}

export async function getDedicatedEntityLinkedToApiKey(apiKey: ApiKey): Promise<Entity | null> {
  const approvals = await prisma.apiKeyApprovalByUserOrEntity.findMany({
    where: {
      api_key_id: apiKey.id,
      status: ApiKeyApprovalStatus.APPROVED,
    },
    include: {
      User: true,
      Entity: true,
    },
  });

  if (!approvals.length) return null;
  if (approvals.length > 1) return null;
  if (!approvals[0].Entity) return null;

  const entity = approvals[0].Entity!;
  if (apiKey.dedicated_to_entity_id !== entity.id) {
    return null;
  }
  // une entité supprimée par l'admin ne donne plus accès à ses données via sa clé dédiée
  if (entity.deleted_at) return null;

  return entity;
}

export async function getRequestedUser(
  apiKey: ApiKey,
  email: string
): Promise<{ error?: string; user?: User }> {
  if (!email) {
    return {
      error: `Il manque l'email dans la requête. Si vous pensez que c'est une erreur, veuillez contacter le support via le formulaire de contact https://zacharie.beta.gouv.fr/contact.`,
    };
  }

  const user = await prisma.user.findUnique({
    where: {
      email: email,
    },
  });

  // Utilisateur inconnu, supprimé, demande absente, en attente ou rejetée : même réponse, pour que la
  // clé ne puisse pas tester l'existence d'un compte. Un utilisateur supprimé ne partage plus ses
  // données, même s'il avait approuvé l'accès avant.
  const approval =
    user && !user.deleted_at
      ? await prisma.apiKeyApprovalByUserOrEntity.findFirst({
          where: {
            api_key_id: apiKey?.id,
            user_id: user.id,
          },
        })
      : null;

  if (!user || user.deleted_at || approval?.status !== ApiKeyApprovalStatus.APPROVED) {
    return {
      error: `Votre clé n'a pas d'accès approuvé aux données de cet utilisateur. Faites d'abord un appel POST /approval-request/user avec son email : l'utilisateur doit ensuite approuver la demande sur https://zacharie.beta.gouv.fr/app/chasseur/profil/partage-de-mes-donnees (il se connecte puis clique sur 'Paramètres' puis 'Partage de mes données'). Si vous pensez que c'est une erreur, veuillez contacter le support via le formulaire de contact https://zacharie.beta.gouv.fr/contact.`,
    };
  }

  return {
    user: user,
  };
}

function apiKeyIsAuthorized(apiKey: ApiKey, requiredScopes: ApiKeyScope[] = [], requireAllScopes = false) {
  if (!apiKey.active || apiKey.deleted_at || (apiKey.expires_at && apiKey.expires_at <= new Date())) {
    return false;
  }
  if (!requiredScopes.length) return true;
  return requireAllScopes
    ? requiredScopes.every((scope) => apiKey.scopes.includes(scope))
    : requiredScopes.some((scope) => apiKey.scopes.includes(scope));
}

export const checkApiKeyIsValidMiddleware =
  (scopes: Array<ApiKeyScope>) =>
  async (req: RequestWithApiKey, res: express.Response, next: express.NextFunction) => {
    const apiKey = req.apiKey;
    if (!apiKeyIsAuthorized(apiKey)) {
      const error = new Error(
        "Votre clé n'est pas active. Si vous pensez que c'est une erreur, veuillez contacter le support via le formulaire de contact https://zacharie.beta.gouv.fr/contact."
      );
      res.status(401);
      return next(error);
    }
    if (!apiKeyIsAuthorized(apiKey, scopes)) {
      const error = new Error(
        "Votre clé n'est pas autorisée à accéder à cette ressource. Si vous pensez que c'est une erreur, veuillez contacter le support via le formulaire de contact https://zacharie.beta.gouv.fr/contact."
      );
      res.status(401);
      return next(error);
    }
    next();
  };

// Événements webhook réellement émis (cf sendWebhook + carcasse-side-effects / fei-side-effects).
// Doit rester aligné avec l'enum documenté dans les deux swagger.
export type WebhookEvent =
  | 'USER_APPROVED_ACCESS'
  | 'USER_REJECTED_ACCESS'
  | 'FEI_APPROBATION_MISE_SUR_LE_MARCHE'
  | 'CARCASSE_ASSIGNEE_AU_PROCHAIN_DETENTEUR'
  | 'CARCASSE_ASSIGNEE_AU_SVI'
  | 'CARCASSE_CLOTUREE'
  | 'FEI_CLOTUREE';

export async function sendWebhook(
  userId: string | null,
  event: WebhookEvent,
  {
    feiNumero = undefined,
    carcasseZacharieId = undefined,
    userApprovals = undefined,
  }: {
    feiNumero?: string;
    carcasseZacharieId?: string;
    userApprovals?: Array<ApiKeyApprovalByUserOrEntity & { ApiKey: ApiKey }>;
  }
) {
  const requiredScopes = [
    ...(feiNumero ? [ApiKeyScope.FEI_READ_FOR_USER] : []),
    ...(carcasseZacharieId ? [ApiKeyScope.CARCASSE_READ_FOR_USER] : []),
  ];
  if (!userApprovals) {
    // sans user, `user_id: null` matcherait toutes les approbations d'entité
    if (!userId) return;
    userApprovals = await prisma.apiKeyApprovalByUserOrEntity.findMany({
      where: {
        user_id: userId,
      },
      include: {
        ApiKey: true,
      },
    });
  }
  // Même périmètre que les routes /user de l'API v1 : seulement les carcasses que l'utilisateur
  // partage (les siennes, et celles des entités dont il est ADMIN). Calculé une fois, au besoin.
  let accessWhere: Prisma.CarcasseWhereInput | null | undefined = undefined;
  for (const userApproval of userApprovals) {
    if (userApproval.status !== ApiKeyApprovalStatus.APPROVED) continue;
    const apiKey = userApproval.ApiKey;
    if (!apiKeyIsAuthorized(apiKey, requiredScopes, true)) continue;
    if (!apiKey.webhook_url) continue;
    // en dev, le bac à sable de l'API reçoit les webhooks en http://localhost
    if (!apiKey.webhook_url.startsWith('https://') && !IS_DEV_OR_TEST) continue;
    let fei: FeiGetForApi | null = null;
    let carcasses: CarcasseGetForApi[] = [];
    let carcassesFei: FeiGetForApi | null = null;
    if (feiNumero || carcasseZacharieId) {
      if (accessWhere === undefined) {
        const user = userId ? await prisma.user.findUnique({ where: { id: userId } }) : null;
        accessWhere = user && !user.deleted_at ? await getCarcasseAccessWhereForApiUser(user) : null;
      }
      // hors du périmètre partagé par l'utilisateur : aucun webhook, pas même l'événement
      if (!accessWhere) return;
    }
    if (feiNumero) {
      carcasses = await prisma.carcasse.findMany({
        where: {
          AND: [accessWhere!, { fei_numero: feiNumero, deleted_at: null }],
        },
        select: carcasseForApiSelect,
      });
      if (carcasses.length) {
        fei = await prisma.fei.findUnique({
          where: {
            numero: feiNumero,
            deleted_at: null,
          },
          select: feiForApiSelect,
        });
      }
      carcassesFei = fei;
      if (!fei) return;
    }
    if (carcasseZacharieId) {
      const carcasse = await prisma.carcasse.findUnique({
        where: {
          zacharie_carcasse_id: carcasseZacharieId,
          deleted_at: null,
          AND: [accessWhere!],
        },
        select: carcasseForApiSelect,
      });
      if (!carcasse) return;
      carcasses.push(carcasse);
      // la FEI ne sert qu'aux noms examinateur / premier détenteur de la carcasse
      carcassesFei ??= await prisma.fei.findUnique({
        where: { numero: carcasse.fei_numero },
        select: feiForApiSelect,
      });
    }
    // même forme que les réponses de l'API v1 (cf WebhookPayload dans les swagger)
    const payload = {
      event,
      fei: fei ? mapFeiForApi(fei, carcasses) : null,
      carcasses: carcasses.map((carcasse) => mapCarcasseForApi(carcasse, carcassesFei)),
    };
    const body = JSON.stringify(payload);
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 10000); // 10s timeout

    fetch(apiKey.webhook_url, {
      method: 'POST',
      body,
      headers: {
        'Content-Type': 'application/json',
        ...signWebhookBody(apiKey.private_key, body),
      },
      signal: controller.signal,
    })
      .then((res) => {
        clearTimeout(timeoutId); // Clear timeout on success
        return prisma.apiKeyLog.create({
          data: {
            api_key_id: apiKey.id,
            action: ApiKeyLogAction.WEBHOOK_SENT,
            endpoint: `POST ${apiKey.webhook_url} ${event} ${feiNumero} ${carcasseZacharieId} ${res.status}`,
          },
        });
      })
      .catch((err) => {
        clearTimeout(timeoutId); // Clear timeout on error
        console.error(`Failed to send webhook for event ${event} to ${apiKey.webhook_url}`, err);
      });
  }
}

// la clé privée ne quitte jamais Zacharie : elle sert seulement de secret HMAC.
// Le destinataire recalcule HMAC-SHA256(clé, `${timestamp}.${body}`) et compare.
export function signWebhookBody(privateKey: string, body: string, timestamp = Math.floor(Date.now() / 1000)) {
  const signature = crypto.createHmac('sha256', privateKey).update(`${timestamp}.${body}`).digest('hex');
  return {
    'X-Zacharie-Timestamp': String(timestamp),
    'X-Zacharie-Signature': `sha256=${signature}`,
  };
}
