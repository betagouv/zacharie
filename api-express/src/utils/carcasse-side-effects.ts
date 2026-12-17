import {
  Carcasse,
  EntityRelationStatus,
  EntityRelationType,
  EntityTypes,
  FeiOwnerRole,
  IPM2Decision,
  User,
  UserNotifications,
  UserRoles,
} from '@prisma/client';
import prisma from '~/prisma';
import sendNotificationToUser, { type PushWording } from '~/service/notifications';
import {
  formatCarcasseManquanteChasseurEmail,
  formatCarcasseRefusChasseurEmail,
  formatCircuitCourtAssignedTemplateEmail,
  formatFeiAssignedTemplateEmail,
  formatFeiUnassignedTemplateEmail,
  formatFeiClosedEmail,
  formatRenvoiExpediteurEmail,
  formatSaisieChasseurEmail,
  formatSviAssignedEmail,
} from '~/utils/formatCarcasseEmail';
import { getCircuitCourtFeiUrl, getFeiUrlForRole } from '~/utils/fei-url';
import { checkGenerateCertificat } from '~/utils/generate-certificats';
import { isCarcasseDone } from '~/utils/is-carcasse-done';
import { sendWebhook, type WebhookEvent } from '~/utils/api';
import {
  getEmailDeliveryFailure,
  sendEmail,
  updateBrevoChasseurDeal,
  updateBrevoETGDealPremiereFiche,
  updateBrevoSVIDealPremiereFiche,
} from '~/third-parties/brevo';
import { capture } from '~/third-parties/sentry';
import { getFichePdf } from '~/templates/get-fiche-pdf';
import { nextVersion } from '~/utils/sync-version';
import { BrevoTemplateId } from '~/third-parties/brevo-templates';
import { VITE_APP_URL } from '~/config';

async function notifyExaminateurAndPremierDetenteur({
  fei_numero,
  title,
  email,
  push,
  notificationLogAction,
  emailTemplateId,
  emailTemplateParams,
}: {
  fei_numero: string;
  title: string;
  email: string;
  push: PushWording;
  notificationLogAction: string;
  emailTemplateId?: number;
  emailTemplateParams?: Record<string, unknown>;
}) {
  const [examinateurInitial, premierDetenteur] = await prisma.fei
    .findUnique({
      where: { numero: fei_numero },
      include: {
        FeiExaminateurInitialUser: true,
        FeiPremierDetenteurUser: true,
      },
    })
    .then((fei) => {
      return [fei?.FeiExaminateurInitialUser, fei?.FeiPremierDetenteurUser];
    });

  const notification = {
    title,
    email,
    push,
    notificationLogAction,
    emailTemplateId,
    emailTemplateParams,
  };

  await sendNotificationToUser({ user: examinateurInitial!, ...notification });

  if (premierDetenteur?.id !== examinateurInitial?.id) {
    await sendNotificationToUser({ user: premierDetenteur!, ...notification });
  }
}

// Le premier détenteur peut être une entité (association) : premier_detenteur_user_id est alors null.
async function webhookExaminateurAndPremierDetenteur(carcasse: Carcasse, event: WebhookEvent) {
  await sendWebhook(carcasse.examinateur_initial_user_id, event, {
    carcasseZacharieId: carcasse.zacharie_carcasse_id,
  });
  if (
    carcasse.premier_detenteur_user_id &&
    carcasse.premier_detenteur_user_id !== carcasse.examinateur_initial_user_id
  ) {
    await sendWebhook(carcasse.premier_detenteur_user_id, event, {
      carcasseZacharieId: carcasse.zacharie_carcasse_id,
    });
  }
}

export async function trackFirstFeiTreated(
  existingCarcasse: Carcasse,
  updatedCarcasse: Carcasse,
  user: User
) {
  if (user.at_least_one_fei_treated) return;

  if (user.roles.includes(UserRoles.CHASSEUR)) {
    if (updatedCarcasse.examinateur_initial_user_id === user.id) {
      if (updatedCarcasse.examinateur_initial_date_approbation_mise_sur_le_marche) {
        const updatedUser = await prisma.user.update({
          where: { id: user.id },
          data: {
            at_least_one_fei_treated: updatedCarcasse.examinateur_initial_date_approbation_mise_sur_le_marche,
          },
        });
        await updateBrevoChasseurDeal(updatedUser);
      }
    } else if (updatedCarcasse.premier_detenteur_user_id === user.id) {
      if (updatedCarcasse.current_owner_user_id !== user.id) {
        const updatedUser = await prisma.user.update({
          where: { id: user.id },
          data: { at_least_one_fei_treated: updatedCarcasse.updated_at },
        });
        await updateBrevoChasseurDeal(updatedUser);
      }
    }
  }
}

export async function trackEtgFirstFei(existingCarcasse: Carcasse, updatedCarcasse: Carcasse) {
  if (
    existingCarcasse.current_owner_role === FeiOwnerRole.ETG &&
    updatedCarcasse.current_owner_role !== FeiOwnerRole.ETG
  ) {
    const etg = await prisma.entity.findUnique({
      where: {
        id: existingCarcasse.current_owner_entity_id,
        deleted_at: null,
      },
    });
    if (etg?.type === EntityTypes.ETG) {
      if (!etg.at_least_one_fei_treated) {
        await updateBrevoETGDealPremiereFiche(etg);
        await prisma.entity.update({
          where: { id: etg.id },
          data: { at_least_one_fei_treated: updatedCarcasse.updated_at },
        });
      }
    }
  }
}

export async function notifySaisieChasseur(existingCarcasse: Carcasse, updatedCarcasse: Carcasse) {
  if (
    existingCarcasse.svi_ipm2_decision !== updatedCarcasse.svi_ipm2_decision &&
    (updatedCarcasse.svi_ipm2_decision === IPM2Decision.SAISIE_PARTIELLE ||
      updatedCarcasse.svi_ipm2_decision === IPM2Decision.SAISIE_TOTALE)
  ) {
    const { object, text, params, push } = formatSaisieChasseurEmail(updatedCarcasse);
    await notifyExaminateurAndPremierDetenteur({
      fei_numero: existingCarcasse.fei_numero,
      title: object,
      email: text,
      emailTemplateId: BrevoTemplateId.CARCASSE_SAISIE,
      emailTemplateParams: params,
      push,
      notificationLogAction: `CARCASSE_SAISIE_${updatedCarcasse.zacharie_carcasse_id}`,
    });
  }
}

export async function notifyManquanteChasseur(existingCarcasse: Carcasse, updatedCarcasse: Carcasse) {
  if (
    !existingCarcasse.intermediaire_carcasse_manquante &&
    updatedCarcasse.intermediaire_carcasse_manquante
  ) {
    const { object, text, params, push } = await formatCarcasseManquanteChasseurEmail(updatedCarcasse);
    await notifyExaminateurAndPremierDetenteur({
      fei_numero: existingCarcasse.fei_numero,
      title: object,
      email: text,
      emailTemplateId: BrevoTemplateId.CARCASSE_MANQUANTE,
      emailTemplateParams: params,
      push,
      notificationLogAction: `CARCASSE_MANQUANTE_${updatedCarcasse.zacharie_carcasse_id}`,
    });
  }
}

export async function notifyRefusChasseur(existingCarcasse: Carcasse, updatedCarcasse: Carcasse) {
  if (
    !existingCarcasse.intermediaire_carcasse_refus_intermediaire_id &&
    updatedCarcasse.intermediaire_carcasse_refus_intermediaire_id &&
    updatedCarcasse.intermediaire_carcasse_refus_motif
  ) {
    const { object, text, params, push } = await formatCarcasseRefusChasseurEmail(updatedCarcasse);
    await notifyExaminateurAndPremierDetenteur({
      fei_numero: existingCarcasse.fei_numero,
      title: object,
      email: text,
      emailTemplateId: BrevoTemplateId.CARCASSE_REFUS,
      emailTemplateParams: params,
      push,
      notificationLogAction: `CARCASSE_REFUS_${updatedCarcasse.zacharie_carcasse_id}`,
    });
  }
}

// Quand un destinataire (ETG ou collecteur) clique sur « Renvoyer à l'expéditeur », le next_owner
// de ses carcasses est vidé alors que le current_owner reste inchangé (l'expéditeur). On détecte ce
// cas — distinct d'une prise en charge, où le current_owner devient le destinataire — et on notifie
// l'expéditeur. Le renvoi touche un lot de carcasses ; la dédup notificationLog sur une action par
// (fiche, destinataire qui renvoie) garantit une seule notification.
export async function notifyRenvoiExpediteur(existingCarcasse: Carcasse, updatedCarcasse: Carcasse) {
  const isRenvoi =
    !!existingCarcasse.next_owner_role &&
    !updatedCarcasse.next_owner_role &&
    !!updatedCarcasse.current_owner_user_id &&
    existingCarcasse.current_owner_user_id === updatedCarcasse.current_owner_user_id &&
    existingCarcasse.current_owner_role === updatedCarcasse.current_owner_role;
  if (!isRenvoi) return;

  const expediteur = await prisma.user.findUnique({
    where: { id: updatedCarcasse.current_owner_user_id! },
  });
  if (!expediteur) return;

  const fei = await prisma.fei.findUnique({ where: { numero: updatedCarcasse.fei_numero } });
  if (!fei) return;

  const renvoyeurName =
    existingCarcasse.next_owner_entity_name_cache || existingCarcasse.next_owner_user_name_cache || null;
  const action = `FEI_RENVOYEE_${updatedCarcasse.fei_numero}_${existingCarcasse.next_owner_entity_id ?? existingCarcasse.next_owner_user_id}`;

  const { object, text, push } = formatRenvoiExpediteurEmail(
    fei,
    updatedCarcasse.current_owner_role!,
    renvoyeurName,
    updatedCarcasse.premier_detenteur_prochain_detenteur_id_cache
  );
  await sendNotificationToUser({
    user: expediteur,
    title: object,
    email: text,
    push,
    notificationLogAction: action,
  });
}

export async function checkCertificat(existingCarcasse: Carcasse, updatedCarcasse: Carcasse) {
  if (updatedCarcasse.svi_ipm1_date || updatedCarcasse.svi_ipm2_date) {
    await checkGenerateCertificat(existingCarcasse, updatedCarcasse);
  }
}

// La clôture vit désormais par carcasse. Quand une carcasse vient d'être close au SVI ET que
// TOUTES les carcasses de la FEI sont terminales, on :
//   1. maintient le cache FEI Fei.svi_closed_at (consommé par les vues matérialisées et l'API
//      publique v1, qui ne lisent pas la clôture par carcasse) — pendant manuel de la clôture
//      auto qui écrit Fei.automatic_closed_at dans le cron ;
//   2. notifie examinateur + premier détenteur.
// Idempotent : l'écriture FEI est gardée par `!fei.svi_closed_at`, la notif/webhook par
// notificationLog (les carcasses sont persistées avant les side-effects, donc plusieurs d'entre
// elles peuvent voir "toutes terminales" dans le même lot).
export async function closeFeiAndNotifyChasseurOnSviCarcasseClose(
  existingCarcasse: Carcasse,
  updatedCarcasse: Carcasse
) {
  if (existingCarcasse.svi_closed_at || !updatedCarcasse.svi_closed_at) {
    return;
  }
  const carcasses = await prisma.carcasse.findMany({
    where: {
      fei_numero: updatedCarcasse.fei_numero,
      premier_detenteur_prochain_detenteur_id_cache:
        updatedCarcasse.premier_detenteur_prochain_detenteur_id_cache,
    },
  });
  if (!carcasses.every(isCarcasseDone)) return;

  const action = `FEI_MANUAL_CLOSED_${updatedCarcasse.fei_numero}_${updatedCarcasse.premier_detenteur_prochain_detenteur_id_cache}`;
  const examinateur = updatedCarcasse.examinateur_initial_user_id
    ? await prisma.user.findUnique({ where: { id: updatedCarcasse.examinateur_initial_user_id } })
    : null;
  if (examinateur) {
    const already = await prisma.notificationLog.findFirst({
      where: { user_id: updatedCarcasse.examinateur_initial_user_id, action, deleted_at: null },
    });
    if (already) return;
  }

  const { object, text, params, push } = await formatFeiClosedEmail(updatedCarcasse.fei_numero, carcasses);
  const notification = {
    title: object,
    email: text,
    push,
    notificationLogAction: action,
    emailTemplateId: BrevoTemplateId.FEI_CLOSED,
    emailTemplateParams: params,
  };

  if (examinateur) {
    await sendNotificationToUser({ user: examinateur, ...notification });
  }

  if (
    updatedCarcasse.premier_detenteur_user_id &&
    updatedCarcasse.premier_detenteur_user_id !== updatedCarcasse.examinateur_initial_user_id
  ) {
    const premierDetenteur = await prisma.user.findUnique({
      where: { id: updatedCarcasse.premier_detenteur_user_id },
    });
    if (premierDetenteur) {
      await sendNotificationToUser({ user: premierDetenteur, ...notification });
    }
  }

  await webhookExaminateurAndPremierDetenteur(updatedCarcasse, 'CARCASSE_CLOTUREE');
}

export async function webhookOwnerChange(existingCarcasse: Carcasse, updatedCarcasse: Carcasse) {
  if (existingCarcasse.current_owner_role !== updatedCarcasse.current_owner_role) {
    await sendWebhook(existingCarcasse.current_owner_user_id!, 'CARCASSE_ASSIGNEE_AU_PROCHAIN_DETENTEUR', {
      carcasseZacharieId: updatedCarcasse.zacharie_carcasse_id,
    });
  }
}

export async function notifySviAssignment(
  existingCarcasse: Carcasse,
  updatedCarcasse: Carcasse
): Promise<boolean> {
  if (
    existingCarcasse.next_owner_role === FeiOwnerRole.SVI ||
    updatedCarcasse.next_owner_role !== FeiOwnerRole.SVI
  ) {
    return false;
  }

  const sviUsers = await prisma.user.findMany({
    where: {
      roles: { has: UserRoles.SVI },
      EntityAndUserRelations: {
        some: {
          entity_id: updatedCarcasse.svi_entity_id!,
          relation: EntityRelationType.CAN_HANDLE_CARCASSES_ON_BEHALF_ENTITY,
          status: {
            in: [EntityRelationStatus.ADMIN, EntityRelationStatus.MEMBER],
          },
        },
      },
    },
  });
  // Le side-effect tourne une fois par carcasse, mais la notification couvre toute la fiche :
  // c'est la dédup sur `notificationLogAction` qui garantit un seul envoi par user SVI.
  const { object, text, params, push } = await formatSviAssignedEmail(updatedCarcasse);
  for (const sviUser of sviUsers) {
    await sendNotificationToUser({
      user: sviUser,
      title: object,
      email: text,
      push,
      emailTemplateId: BrevoTemplateId.FEI_TRANSMITTED_TO_SVI,
      emailTemplateParams: params,
      notificationLogAction: `FEI_ASSIGNED_TO_${updatedCarcasse.next_owner_role}_${updatedCarcasse.premier_detenteur_prochain_detenteur_id_cache}_${updatedCarcasse.fei_numero}`,
    });
  }

  const svi = updatedCarcasse.current_owner_entity_id
    ? await prisma.entity.findUnique({
        where: {
          deleted_at: null,
          id: updatedCarcasse.current_owner_entity_id,
        },
      })
    : null;
  if (svi?.type === EntityTypes.SVI) {
    if (!svi.at_least_one_fei_treated) {
      await updateBrevoSVIDealPremiereFiche(svi);
      await prisma.entity.update({
        where: { id: svi.id },
        data: { at_least_one_fei_treated: updatedCarcasse.updated_at },
      });
    }
  }

  await webhookExaminateurAndPremierDetenteur(updatedCarcasse, 'CARCASSE_ASSIGNEE_AU_SVI');

  return true;
}

// Délai laissé à Brevo pour remonter un rebond ou un blocage avant qu'on lui demande le statut.
export const CIRCUIT_COURT_DELIVERY_CHECK_DELAY_MS = 10_000;

type CircuitCourtNotReachedReason = 'NO_RECIPIENT' | 'SEND_FAILED' | 'NOT_DELIVERED';

function scheduleCircuitCourtDeliveryCheck(
  messageId: string,
  recipientEmail: string,
  updatedCarcasse: Carcasse,
  sender: User
) {
  setTimeout(async () => {
    try {
      const failure = await getEmailDeliveryFailure(messageId, recipientEmail);
      if (failure) {
        await alertSenderCircuitCourtNotReached(updatedCarcasse, sender, 'NOT_DELIVERED');
      }
    } catch (error) {
      capture(error as Error, { extra: { messageId, fei_numero: updatedCarcasse.fei_numero } });
    }
  }, CIRCUIT_COURT_DELIVERY_CHECK_DELAY_MS);
}

// Email texte à l'expéditeur quand la fiche n'a pas atteint le destinataire circuit court. Envoyé
// même si l'expéditeur a désactivé les emails : c'est son seul moyen de le savoir. Dédupliqué par
// fiche et destinataire, car le side-effect tourne une fois par carcasse.
async function alertSenderCircuitCourtNotReached(
  updatedCarcasse: Carcasse,
  sender: User,
  reason: CircuitCourtNotReachedReason
) {
  if (!sender.email) return;
  const action = `FEI_CIRCUIT_COURT_NOT_REACHED_${updatedCarcasse.fei_numero}_${updatedCarcasse.premier_detenteur_prochain_detenteur_id_cache}`;
  const existing = await prisma.notificationLog.findFirst({
    where: { user_id: sender.id, type: UserNotifications.EMAIL, action },
  });
  if (existing) return;

  const entity = await prisma.entity.findUnique({
    where: { id: updatedCarcasse.next_owner_entity_id },
    select: { nom_d_usage: true, raison_sociale: true },
  });
  const entityName = entity?.nom_d_usage || entity?.raison_sociale || 'votre destinataire';
  const numero = updatedCarcasse.fei_numero;

  const explanation = {
    NO_RECIPIENT: `Aucun compte de ${entityName} ne reçoit les emails de Zacharie.`,
    SEND_FAILED: `L'envoi de l'email à ${entityName} a échoué.`,
    NOT_DELIVERED: `L'email n'a pas pu être distribué à l'adresse de ${entityName}.`,
  }[reason];
  const whatToDo =
    reason === 'NOT_DELIVERED'
      ? `Vous avez reçu une copie de cet email, avec le résumé de la fiche en pièce jointe : transférez-le directement à ${entityName}.`
      : `Prenez contact avec ${entityName} pour lui transmettre les informations de la fiche.`;
  const subject = `La fiche ${numero} n'a pas pu être envoyée à ${entityName}`;
  const text = [
    `Bonjour,`,
    `Vous avez attribué la fiche ${numero} à ${entityName}, mais ${entityName} n'a pas reçu l'email avec la fiche. ${explanation}`,
    whatToDo,
    `Ce message a été généré automatiquement par l'application Zacharie.`,
  ].join('\n\n');

  const sent = await sendEmail({ emails: [sender.email], subject, text });
  // Envoi raté : pas de log, sinon la dédup bloquerait le renvoi à la carcasse suivante.
  if (!sent) return;
  await prisma.notificationLog.create({
    data: {
      user_id: sender.id,
      type: UserNotifications.EMAIL,
      email: sender.email,
      action,
      payload: JSON.stringify({ title: subject, body: text, reason }),
    },
  });
}

export async function notifyCircuitCourt(
  existingCarcasse: Carcasse,
  updatedCarcasse: Carcasse,
  user: User
): Promise<boolean> {
  if (existingCarcasse.next_owner_role === updatedCarcasse.next_owner_role) {
    return false;
  }

  const circuitCourtRoles: Array<FeiOwnerRole> = [
    FeiOwnerRole.COMMERCE_DE_DETAIL,
    FeiOwnerRole.CANTINE_OU_RESTAURATION_COLLECTIVE,
    FeiOwnerRole.ASSOCIATION_CARITATIVE,
    FeiOwnerRole.REPAS_DE_CHASSE_OU_ASSOCIATIF,
    FeiOwnerRole.CONSOMMATEUR_FINAL,
    FeiOwnerRole.CIRCUIT_COURT,
  ];
  if (!circuitCourtRoles.includes(updatedCarcasse.next_owner_role)) {
    return false;
  }

  const usersWorkingForEntity = (
    await prisma.entityAndUserRelations.findMany({
      where: {
        entity_id: updatedCarcasse.next_owner_entity_id!,
        relation: EntityRelationType.CAN_HANDLE_CARCASSES_ON_BEHALF_ENTITY,
        status: {
          in: [EntityRelationStatus.ADMIN, EntityRelationStatus.MEMBER],
        },
        deleted_at: null,
      },
      include: {
        UserRelatedWithEntity: {
          select: {
            id: true,
            web_push_tokens: true,
            native_push_tokens: true,
            notifications: true,
            prenom: true,
            nom_de_famille: true,
            email: true,
          },
        },
      },
    })
  ).map((relation) => relation.UserRelatedWithEntity);

  const carcasses = await prisma.carcasse.findMany({
    where: {
      fei_numero: updatedCarcasse.fei_numero,
      premier_detenteur_prochain_detenteur_id_cache:
        updatedCarcasse.premier_detenteur_prochain_detenteur_id_cache,
      deleted_at: null,
    },
  });

  // Repas de chasse de l'association premier détenteur : elle garde ses propres carcasses,
  // il n'y a personne à prévenir.
  const repasDeChasseDuPremierDetenteur =
    updatedCarcasse.next_owner_entity_id === updatedCarcasse.premier_detenteur_entity_id;
  if (!repasDeChasseDuPremierDetenteur) {
    // Le PDF récapitule toute la fiche : un seul rendu pour tous les destinataires.
    const fichePdf = await getFichePdf(updatedCarcasse, carcasses);

    const circuitCourtUrl = getCircuitCourtFeiUrl(
      updatedCarcasse.fei_numero,
      updatedCarcasse.premier_detenteur_prochain_detenteur_id_cache
    );

    const recipients = usersWorkingForEntity.filter((nextOwner) => nextOwner.id !== user.id);
    // L'expéditeur est en copie d'un seul email (le premier destinataire qui reçoit les emails), pour
    // ne pas recevoir une copie par membre de l'entité.
    const copyRecipient = recipients.find((nextOwner) =>
      nextOwner.notifications.includes(UserNotifications.EMAIL)
    );
    if (!copyRecipient) {
      await alertSenderCircuitCourtNotReached(updatedCarcasse, user, 'NO_RECIPIENT');
    }

    for (const nextOwner of recipients) {
      const email = [
        `Bonjour,`,
        `${user.prenom} ${user.nom_de_famille} vous a attribué une nouvelle fiche. Vous trouverez un résumé en pièce jointe, à conserver pour votre enregistrement.`,
        `Pour consulter la fiche, rendez-vous sur Zacharie avec votre email ${nextOwner.email} : ${circuitCourtUrl}`,
        `Ce message a été généré automatiquement par l'application Zacharie. Si vous avez des questions sur l'attribution de cette fiche, n'hésitez pas à contacter la personne qui vous l'a envoyée.`,
      ].join('\n\n');
      const emailResult = await sendNotificationToUser({
        user: nextOwner as User,
        title: `${user.prenom} ${user.nom_de_famille} vous a attribué une fiche d'examen initial du gibier sauvage n° ${updatedCarcasse?.fei_numero}`,
        email: email,
        push: {
          title: 'Nouvelle fiche reçue',
          body: `${user.prenom} ${user.nom_de_famille} vous a attribué la fiche ${updatedCarcasse.fei_numero}.`,
        },
        emailTemplateId: BrevoTemplateId.FEI_ASSIGNED_CIRCUIT_COURT,
        emailTemplateParams: formatCircuitCourtAssignedTemplateEmail(updatedCarcasse, user, nextOwner.email),
        notificationLogAction: `FEI_ASSIGNED_TO_${updatedCarcasse.next_owner_role}_${updatedCarcasse.fei_numero}_${updatedCarcasse.premier_detenteur_prochain_detenteur_id_cache}`,
        attachments: [
          {
            content: fichePdf,
            name: `${updatedCarcasse.fei_numero}.pdf`,
          },
        ],
        cc: nextOwner === copyRecipient && user.email ? [user.email] : undefined,
      });
      if (nextOwner === copyRecipient) {
        if (emailResult.status === 'FAILED') {
          await alertSenderCircuitCourtNotReached(updatedCarcasse, user, 'SEND_FAILED');
        }
        if (emailResult.status === 'SENT' && emailResult.messageId) {
          // Pas d'await : la vérification ne doit pas retarder la synchronisation.
          scheduleCircuitCourtDeliveryCheck(emailResult.messageId, nextOwner.email, updatedCarcasse, user);
        }
      }
    }
  }

  await webhookExaminateurAndPremierDetenteur(updatedCarcasse, 'CARCASSE_ASSIGNEE_AU_PROCHAIN_DETENTEUR');

  const allInCircuitCourt =
    carcasses.length > 0 &&
    carcasses.every((c) => {
      const role = c.next_owner_role ?? c.current_owner_role;
      return role != null && circuitCourtRoles.includes(role);
    });
  if (allInCircuitCourt) {
    await prisma.carcasse.updateMany({
      where: {
        fei_numero: updatedCarcasse.fei_numero,
        premier_detenteur_prochain_detenteur_id_cache:
          updatedCarcasse.premier_detenteur_prochain_detenteur_id_cache,
        deleted_at: null,
      },
      data: { svi_automatic_closed_at: new Date(), ...nextVersion(user.id) },
    });
  }

  return true;
}

// Partage entre chasseurs : le premier détenteur clôture la fiche en partageant ses carcasses avec des
// chasseurs. Un chasseur inscrit sur Zacharie reçoit une notification (la fiche apparaît chez lui,
// clôturée) ; les autres adresses reçoivent le résumé de la fiche en PDF, comme un commerce de détail.
export async function notifyPartageEntreChasseurs(
  existingCarcasse: Carcasse,
  updatedCarcasse: Carcasse,
  user: User
) {
  if (existingCarcasse.partage_entre_chasseurs_at || !updatedCarcasse.partage_entre_chasseurs_at) return;
  const emails = updatedCarcasse.partage_entre_chasseurs_emails.filter(
    (email) => email !== user.email?.toLowerCase()
  );
  if (!emails.length) return;

  const numero = updatedCarcasse.fei_numero;
  const sender = `${user.prenom} ${user.nom_de_famille}`;
  // une seule notification par chasseur et par fiche, même si le partage arrive en plusieurs lots
  const action = `PARTAGE_ENTRE_CHASSEURS_${numero}`;

  const users = await prisma.user.findMany({
    where: { email: { in: emails, mode: 'insensitive' }, deleted_at: null },
  });
  const chasseurs = users.filter((recipient) => recipient.roles.includes(UserRoles.CHASSEUR));
  const chasseursEmails = new Set(chasseurs.map((chasseur) => chasseur.email!.toLowerCase()));

  for (const chasseur of chasseurs) {
    const url = getFeiUrlForRole(UserRoles.CHASSEUR, numero, null);
    await sendNotificationToUser({
      user: chasseur,
      title: `${sender} a partagé avec vous la fiche ${numero}`,
      email: [
        `Bonjour,`,
        `${sender} a partagé avec vous du gibier de la fiche d'examen initial n° ${numero}.`,
        `Pour consulter la fiche, rendez-vous sur Zacharie : ${url}`,
        `Ce message a été généré automatiquement par l'application Zacharie. Si vous avez des questions sur cette fiche, n'hésitez pas à contacter la personne qui vous l'a envoyée.`,
      ].join('\n\n'),
      push: {
        title: 'Gibier partagé',
        body: `${sender} a partagé avec vous la fiche ${numero}.`,
        url: `/app/chasseur/fei/${numero}`,
      },
      notificationLogAction: action,
    });
  }

  const autresEmails = emails.filter((email) => !chasseursEmails.has(email));
  if (!autresEmails.length) return;
  const dejaEnvoyes = await prisma.notificationLog.findMany({
    where: { action, email: { in: autresEmails }, type: UserNotifications.EMAIL },
    select: { email: true },
  });
  const dejaEnvoyesEmails = new Set(dejaEnvoyes.map((log) => log.email));
  const aEnvoyer = autresEmails.filter((email) => !dejaEnvoyesEmails.has(email));
  if (!aEnvoyer.length) return;

  // Le PDF récapitule les carcasses partagées de la fiche : un seul rendu pour tous les destinataires.
  const carcasses = await prisma.carcasse.findMany({
    where: { fei_numero: numero, partage_entre_chasseurs_at: { not: null }, deleted_at: null },
  });
  const fichePdf = await getFichePdf(updatedCarcasse, carcasses);
  const subject = `${sender} a partagé avec vous la fiche d'examen initial du gibier sauvage n° ${numero}`;
  for (const email of aEnvoyer) {
    const text = [
      `Bonjour,`,
      `${sender} a partagé avec vous du gibier de la fiche d'examen initial n° ${numero}. Vous trouverez un résumé en pièce jointe, à conserver.`,
      `Inscrivez-vous sur Zacharie avec votre email ${email} pour retrouver cette fiche : ${VITE_APP_URL}/app/connexion/creation-de-compte`,
      `Ce message a été généré automatiquement par l'application Zacharie. Si vous avez des questions sur cette fiche, n'hésitez pas à contacter la personne qui vous l'a envoyée.`,
    ].join('\n\n');
    const sent = await sendEmail({
      emails: [email],
      subject,
      text,
      attachments: [{ content: fichePdf, name: `${numero}.pdf` }],
    });
    // Envoi raté : pas de log, sinon la dédup bloquerait le renvoi à la carcasse suivante.
    if (!sent) continue;
    await prisma.notificationLog.create({
      data: {
        type: UserNotifications.EMAIL,
        email,
        action,
        payload: JSON.stringify({ title: subject, body: text }),
      },
    });
  }
}

// Le prochain détenteur ne lit la carcasse qu'une fois sortie de l'examinateur initial (examen
// certifié, voir carcasse-access.ts) : on le prévient à ce moment-là, pas au simple choix.
function isVisibleToNextOwner(carcasse: Carcasse): boolean {
  return !!carcasse.current_owner_role && carcasse.current_owner_role !== FeiOwnerRole.EXAMINATEUR_INITIAL;
}

// Le prochain détenteur vient de recevoir la carcasse : il a changé, ou l'examen vient d'être certifié.
function nextOwnerJustReceived(
  existingCarcasse: Carcasse,
  updatedCarcasse: Carcasse,
  field: 'next_owner_user_id' | 'next_owner_entity_id'
): boolean {
  if (!updatedCarcasse[field] || !isVisibleToNextOwner(updatedCarcasse)) return false;
  return updatedCarcasse[field] !== existingCarcasse[field] || !isVisibleToNextOwner(existingCarcasse);
}

export async function notifyNextOwnerUser(existingCarcasse: Carcasse, updatedCarcasse: Carcasse, user: User) {
  const nextOwnerId = updatedCarcasse.next_owner_user_id;
  if (!nextOwnerJustReceived(existingCarcasse, updatedCarcasse, 'next_owner_user_id')) {
    return;
  }

  if (nextOwnerId !== user.id) {
    const nextOwner = await prisma.user.findUnique({
      where: { id: nextOwnerId! },
    });
    const role = nextOwner?.roles[0];
    const url = getFeiUrlForRole(
      role,
      updatedCarcasse.fei_numero,
      updatedCarcasse.premier_detenteur_prochain_detenteur_id_cache
    );

    const email = [
      `Bonjour,`,
      `${user.prenom} ${user.nom_de_famille} vous a attribué une nouvelle fiche. Rendez vous sur Zacharie pour la traiter.`,
      `Pour consulter la fiche, rendez-vous sur Zacharie : ${url}`,
      `Ce message a été généré automatiquement par l'application Zacharie. Si vous avez des questions sur l'attribution de cette fiche, n'hésitez pas à contacter la personne qui vous l'a envoyée.`,
    ].join('\n\n');
    await sendNotificationToUser({
      user: nextOwner!,
      title: `${user.prenom} ${user.nom_de_famille} vous a attribué la fiche ${updatedCarcasse?.fei_numero}`,
      email: email,
      push: {
        title: 'Nouvelle fiche à traiter',
        body: `${user.prenom} ${user.nom_de_famille} vous a attribué la fiche ${updatedCarcasse.fei_numero}.`,
      },
      emailTemplateId: BrevoTemplateId.FEI_ASSIGNED,
      emailTemplateParams: formatFeiAssignedTemplateEmail(updatedCarcasse, user, role),
      notificationLogAction: `FEI_ASSIGNED_TO_${updatedCarcasse.next_owner_role}_${updatedCarcasse?.fei_numero}_${updatedCarcasse.premier_detenteur_prochain_detenteur_id_cache}`,
    });
  } else {
    console.log('next owner is the same user', nextOwnerId, user.id);
  }

  // retiré avant la certification : il n'a jamais vu la fiche, rien à lui dire
  if (
    existingCarcasse.next_owner_user_id &&
    existingCarcasse.next_owner_user_id !== nextOwnerId &&
    isVisibleToNextOwner(existingCarcasse)
  ) {
    console.log('need to send notification remove fiche');
    const exNextOwner = await prisma.user.findUnique({
      where: { id: existingCarcasse.next_owner_user_id },
    });
    const email = [
      `Bonjour,`,
      `${user.prenom} ${user.nom_de_famille} vous avait attribué par erreur la fiche d'examen initial n° ${existingCarcasse?.fei_numero}.`,
      'Cette erreur vient d\u2019être corrigée : vous n\u2019êtes plus destinataire de cette fiche.',
      `Ce message a été généré automatiquement par l'application Zacharie. Si vous avez des questions sur l'attribution de cette fiche, n'hésitez pas à contacter la personne qui vous l'a envoyée.`,
    ].join('\n\n');
    await sendNotificationToUser({
      user: exNextOwner!,
      title: `La fiche n° ${existingCarcasse?.fei_numero} ne vous est plus attribuée`,
      email: email,
      push: {
        title: 'Fiche retirée',
        body: `La fiche ${existingCarcasse.fei_numero} ne vous est plus attribuée.`,
      },
      emailTemplateId: BrevoTemplateId.FEI_UNASSIGNED,
      emailTemplateParams: formatFeiUnassignedTemplateEmail(existingCarcasse, user),
      notificationLogAction: `FEI_REMOVED_FROM_${updatedCarcasse.next_owner_role}_${updatedCarcasse?.fei_numero}_${updatedCarcasse.premier_detenteur_prochain_detenteur_id_cache}`,
    });
  }
}

export async function notifyNextOwnerEntity(
  existingCarcasse: Carcasse,
  updatedCarcasse: Carcasse,
  user: User
) {
  if (!nextOwnerJustReceived(existingCarcasse, updatedCarcasse, 'next_owner_entity_id')) {
    return;
  }

  const usersWorkingForEntity = (
    await prisma.entityAndUserRelations.findMany({
      where: {
        entity_id: updatedCarcasse.next_owner_entity_id,
        relation: EntityRelationType.CAN_HANDLE_CARCASSES_ON_BEHALF_ENTITY,
        status: {
          in: [EntityRelationStatus.ADMIN, EntityRelationStatus.MEMBER],
        },
        deleted_at: null,
      },
      include: {
        UserRelatedWithEntity: {
          select: {
            id: true,
            web_push_tokens: true,
            native_push_tokens: true,
            notifications: true,
            prenom: true,
            nom_de_famille: true,
            roles: true,
            email: true,
          },
        },
      },
    })
  ).map((relation) => relation.UserRelatedWithEntity);

  for (const nextOwner of usersWorkingForEntity) {
    if (nextOwner.id !== user.id) {
      const role = nextOwner?.roles[0];
      const url = getFeiUrlForRole(
        role,
        updatedCarcasse.fei_numero,
        updatedCarcasse.premier_detenteur_prochain_detenteur_id_cache
      );

      const email = [
        `Bonjour,`,
        `${user.prenom} ${user.nom_de_famille} vous a attribué une nouvelle fiche. Rendez vous sur Zacharie pour la traiter.`,
        `Pour consulter la fiche, rendez-vous sur Zacharie : ${url}`,
        `Ce message a été généré automatiquement par l'application Zacharie. Si vous avez des questions sur l'attribution de cette fiche, n'hésitez pas à contacter la personne qui vous l'a envoyée.`,
      ].join('\n\n');
      await sendNotificationToUser({
        user: nextOwner as User,
        title: `${user.prenom} ${user.nom_de_famille} vous a attribué la fiche ${updatedCarcasse?.fei_numero}`,
        email: email,
        push: {
          title: 'Nouvelle fiche à traiter',
          body: `${user.prenom} ${user.nom_de_famille} vous a attribué la fiche ${updatedCarcasse.fei_numero}.`,
        },
        emailTemplateId: BrevoTemplateId.FEI_ASSIGNED,
        emailTemplateParams: formatFeiAssignedTemplateEmail(updatedCarcasse, user, role),
        notificationLogAction: `FEI_ASSIGNED_TO_${updatedCarcasse.next_owner_role}_${updatedCarcasse.fei_numero}_${updatedCarcasse.premier_detenteur_prochain_detenteur_id_cache}`,
      });
    }
  }

  await webhookExaminateurAndPremierDetenteur(updatedCarcasse, 'CARCASSE_ASSIGNEE_AU_PROCHAIN_DETENTEUR');
}

export async function webhookIntermediaireClose(existingCarcasse: Carcasse, updatedCarcasse: Carcasse) {
  if (existingCarcasse.intermediaire_closed_at || !updatedCarcasse.intermediaire_closed_at) {
    return;
  }

  await webhookExaminateurAndPremierDetenteur(updatedCarcasse, 'CARCASSE_CLOTUREE');
}

// Chaque side-effect est isolé : l'échec de l'un n'empêche pas les suivants.
async function runSideEffect<T>(
  step: string,
  carcasse: Carcasse,
  user: User,
  fn: () => Promise<T>
): Promise<T | undefined> {
  try {
    return await fn();
  } catch (error) {
    capture(error as Error, {
      extra: { context: 'carcasse_side_effects', step, zacharieCarcasseId: carcasse.zacharie_carcasse_id },
      user,
    });
    return undefined;
  }
}

export async function runCarcasseUpdateSideEffects(
  existingCarcasse: Carcasse,
  updatedCarcasse: Carcasse,
  user: User
) {
  const run = <T>(step: string, fn: (existing: Carcasse, updated: Carcasse) => Promise<T>) =>
    runSideEffect(step, updatedCarcasse, user, () => fn(existingCarcasse, updatedCarcasse));

  await run('trackFirstFeiTreated', (e, u) => trackFirstFeiTreated(e, u, user));
  await run('trackEtgFirstFei', trackEtgFirstFei);
  await run('notifySaisieChasseur', notifySaisieChasseur);
  await run('notifyManquanteChasseur', notifyManquanteChasseur);
  await run('notifyRefusChasseur', notifyRefusChasseur);
  await run('notifyRenvoiExpediteur', notifyRenvoiExpediteur);
  await run('closeFeiAndNotifyChasseurOnSviCarcasseClose', closeFeiAndNotifyChasseurOnSviCarcasseClose);
  await run('checkCertificat', checkCertificat);

  // un compte pas encore activé ne prévient personne : ses fiches ne sont visibles que par lui
  if (!user.activated) return;

  await run('notifyPartageEntreChasseurs', (e, u) => notifyPartageEntreChasseurs(e, u, user));

  // en cas d'échec (undefined), on ne sait pas si la transmission était pour le SVI ou le circuit court :
  // on s'arrête pour ne pas envoyer une notification de prochain détenteur à tort.
  const handledBySvi = await run('notifySviAssignment', notifySviAssignment);
  if (handledBySvi !== false) return;

  const handledByCircuitCourt = await run('notifyCircuitCourt', (e, u) => notifyCircuitCourt(e, u, user));
  if (handledByCircuitCourt !== false) return;

  await run('notifyNextOwnerUser', (e, u) => notifyNextOwnerUser(e, u, user));
  await run('notifyNextOwnerEntity', (e, u) => notifyNextOwnerEntity(e, u, user));
  await run('webhookIntermediaireClose', webhookIntermediaireClose);
}
