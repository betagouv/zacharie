import { Entity, User, UserRoles } from '@prisma/client';
import prisma from '~/prisma';
import crypto from 'crypto';
import { sendEmail } from '~/third-parties/brevo';
import { FEDERATION_ENTITY_TYPES } from '~/utils/federation-stats';

// page où l'invité accepte ou refuse l'invitation
function getInvitationPath(newUser: User, entity?: Entity) {
  if (entity && FEDERATION_ENTITY_TYPES.includes(entity.type)) {
    return newUser.roles.includes(UserRoles.CHASSEUR)
      ? '/app/chasseur/profil/ma-federation'
      : '/app/federation/profil/ma-federation';
  }
  if (newUser.roles.includes(UserRoles.ETG)) return '/app/etg/entreprise/informations';
  if (newUser.roles.includes(UserRoles.SVI)) return '/app/svi/entreprise/informations';
  if (newUser.roles.includes(UserRoles.COLLECTEUR_PRO)) return '/app/collecteur/entreprise/informations';
  return '/app/circuit-court/entreprise/informations';
}

// `destinataire` : le compte représente un destinataire de carcasses enregistré par un chasseur (ou un admin),
// il ne rejoint pas l'équipe de celui qui l'enregistre
export async function inviteUser(
  newUser: User,
  me: User,
  entity?: Entity,
  { destinataire = false }: { destinataire?: boolean } = {}
) {
  let url = destinataire
    ? 'https://zacharie.beta.gouv.fr/app/connexion'
    : `https://zacharie.beta.gouv.fr${getInvitationPath(newUser, entity)}`;
  let password = await prisma.password.findUnique({
    where: {
      user_id: newUser.id,
    },
  });
  // compte sans mot de passe (invitation jamais acceptée) : on renvoie un nouveau lien d'invitation
  const accountAlreadyExists = !!password?.password;
  if (!accountAlreadyExists) {
    const token = crypto.randomUUID();
    password = await prisma.password.upsert({
      where: { user_id: newUser.id },
      update: {
        reset_password_token: token,
        reset_password_last_email_sent_at: new Date(),
      },
      create: {
        user_id: newUser.id,
        password: '',
        reset_password_token: token,
        reset_password_last_email_sent_at: new Date(),
      },
    });
    url = `https://zacharie.beta.gouv.fr/app/connexion/invitation?invitation-token=${token}&email=${encodeURIComponent(newUser.email)}`;
  }

  const equipe = entity && FEDERATION_ENTITY_TYPES.includes(entity.type) ? 'sa fédération' : 'son équipe';
  const addedAsDestinataire = accountAlreadyExists && destinataire;
  const invitationEmail = [
    `Bonjour,`,
    addedAsDestinataire
      ? `${me.prenom} ${me.nom_de_famille} a enregistré ${entity?.nom_d_usage ?? 'votre établissement'} comme destinataire de carcasses de gibier sur Zacharie, avec votre adresse email. Vous retrouverez les fiches qui vous sont transmises dans votre compte Zacharie : ${url}.`
      : accountAlreadyExists
        ? `${me.prenom} ${me.nom_de_famille} vous invite à rejoindre ${equipe}${entity ? ` (${entity.nom_d_usage})` : ''} sur Zacharie. Connectez-vous avec votre compte existant pour accepter ou refuser l'invitation en cliquant sur le lien suivant: ${url}.`
        : `Votre compte Zacharie a été créé, vous pouvez désormais accéder à l'application en cliquant sur le lien suivant: ${url}.`,
    `N’hésitez pas à nous contacter si besoin,`,
    `L’équipe Zacharie`,
    `Ce message a été généré automatiquement par l’application Zacharie. Si c'est une erreur, veuillez ignorer ce message.`,
  ].join('\n\n');
  await sendEmail({
    emails: [newUser.email],
    subject: addedAsDestinataire
      ? `${me.prenom} ${me.nom_de_famille} vous a ajouté comme destinataire de carcasses sur Zacharie`
      : accountAlreadyExists
        ? `${me.prenom} ${me.nom_de_famille} vous invite à rejoindre ${equipe} sur Zacharie`
        : `${me.prenom} ${me.nom_de_famille} vous a invité à rejoindre Zacharie`,
    text: invitationEmail,
  });
}
