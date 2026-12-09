import {
  EntityRelationStatus,
  EntityRelationType,
  EntityTypes,
  Prisma,
  type Entity,
  type User,
  UserRoles,
} from '@prisma/client';
import { z } from 'zod';
import prisma from '~/prisma';
import {
  createBrevoContact,
  updateBrevoContact,
  linkBrevoCompanyToContact,
  sendEmail,
  updateOrCreateBrevoCompany,
} from '~/third-parties/brevo';
import createUserId from '~/utils/createUserId';
import { inviteUser } from '~/utils/invite-user';
import { sanitize } from '~/utils/sanitize';
import { classifyDestinataire } from '~/utils/classify-destinataire';
import { findSameDestinataire } from '~/utils/match-destinataire-existant';
import { capture } from '~/third-parties/sentry';

// un destinataire ne s'inscrit pas lui-même sur Zacharie : un chasseur, un ETG ou un admin
// le pré-enregistre avec le compte de son représentant, qui reçoit une invitation.
// Le collecteur pro n'est pas du circuit court, mais un chasseur peut le pré-enregistrer de la même façon.
const destinataireBaseSchema = z.object({
  raison_sociale: z.string().trim().min(1),
  address_ligne_1: z.string(),
  address_ligne_2: z.string(),
  code_postal: z.string(),
  // une adresse invalide est refusée : le représentant ne recevrait jamais son invitation
  email: z.string().trim().toLowerCase().email(),
  nom_de_famille: z.string(),
  prenom: z.string(),
  ville: z.string(),
  siret: z.string().optional(),
  zacharie_compatible: z.boolean().optional(),
});

export const destinataireSchema = destinataireBaseSchema.extend({
  qualite_du_destinataire: z.string().trim().optional(),
  type: z.enum([
    EntityTypes.COLLECTEUR_PRO,
    EntityTypes.COMMERCE_DE_DETAIL,
    EntityTypes.CANTINE_OU_RESTAURATION_COLLECTIVE,
    EntityTypes.ASSOCIATION_CARITATIVE,
    EntityTypes.REPAS_DE_CHASSE_OU_ASSOCIATIF,
    EntityTypes.CONSOMMATEUR_FINAL,
    EntityTypes.CIRCUIT_COURT,
  ]),
});

// le chasseur ne choisit pas le type du destinataire : il dit s'il est particulier ou professionnel,
// et décrit librement le professionnel. Le type est déduit ensuite (cf. classifyDestinataire)
export const chasseurDestinataireSchema = z.discriminatedUnion('particulier', [
  destinataireBaseSchema.extend({ particulier: z.literal(true) }),
  destinataireBaseSchema.extend({
    particulier: z.literal(false),
    qualite_du_destinataire: z.string().trim().min(1),
  }),
]);

export function chasseurDestinataireToInput(
  body: z.infer<typeof chasseurDestinataireSchema>
): DestinataireInput {
  const { particulier, ...rest } = body;
  return { ...rest, type: particulier ? EntityTypes.CONSOMMATEUR_FINAL : EntityTypes.CIRCUIT_COURT };
}

// les entités professionnelles auxquelles un chasseur transmet des carcasses (hors particuliers)
const PROFESSIONAL_RECIPIENT_TYPES: Array<EntityTypes> = [
  EntityTypes.ETG,
  EntityTypes.COLLECTEUR_PRO,
  EntityTypes.COMMERCE_DE_DETAIL,
  EntityTypes.CANTINE_OU_RESTAURATION_COLLECTIVE,
  EntityTypes.ASSOCIATION_CARITATIVE,
  EntityTypes.REPAS_DE_CHASSE_OU_ASSOCIATIF,
  EntityTypes.CIRCUIT_COURT,
];

// les rôles d'un gérant qui peut représenter plusieurs établissements destinataires (plusieurs boutiques)
const CIRCUIT_COURT_ROLES: Array<UserRoles> = [
  UserRoles.COMMERCE_DE_DETAIL,
  UserRoles.CANTINE_OU_RESTAURATION_COLLECTIVE,
  UserRoles.ASSOCIATION_CARITATIVE,
  UserRoles.REPAS_DE_CHASSE_OU_ASSOCIATIF,
  UserRoles.CIRCUIT_COURT,
];

export type DestinataireInput = z.infer<typeof destinataireSchema>;

// `entity` est null quand la création est refusée : `status` et `error` portent alors la réponse HTTP.
// `existingEntity` est renseigné quand le destinataire est déjà enregistré sur Zacharie.
export type CreateDestinataireResult = {
  entity: Entity | null;
  existingEntity?: Entity;
  status: number;
  error: string;
};

export async function createDestinataire(
  body: DestinataireInput,
  invitedBy: User
): Promise<CreateDestinataireResult> {
  const data: Prisma.EntityUncheckedCreateInput = {
    raison_sociale: sanitize(body.raison_sociale).trim(),
    nom_d_usage: sanitize(body.raison_sociale).trim(),
    type: body.type,
    address_ligne_1: sanitize(body.address_ligne_1),
    address_ligne_2: sanitize(body.address_ligne_2),
    code_postal: sanitize(body.code_postal).trim(),
    ville: sanitize(body.ville),
    siret: sanitize(body.siret ?? '').replace(/\s/g, '') || null,
    qualite_du_destinataire: sanitize(body.qualite_du_destinataire ?? '').trim() || null,
    zacharie_compatible: true,
  };

  // Un particulier (consommateur final) est propre au chasseur qui l'enregistre : il n'est jamais
  // retrouvé parmi les entités existantes (ce serait révéler l'adresse d'une personne), et un
  // professionnel n'est jamais retrouvé parmi les particuliers.
  const isConsommateurFinal = body.type === EntityTypes.CONSOMMATEUR_FINAL;

  // un destinataire professionnel déjà enregistré sur Zacharie ne doit pas être créé en double.
  // On le retrouve par SIRET, sinon par raison sociale + code postal, quel que soit le type saisi :
  // un ETG saisi comme commerce de détail est retrouvé comme ETG.
  const existingEntity = isConsommateurFinal
    ? null
    : await prisma.entity.findFirst({
        where: {
          deleted_at: null,
          type: { in: PROFESSIONAL_RECIPIENT_TYPES },
          ...(data.siret
            ? { siret: data.siret }
            : {
                raison_sociale: { equals: data.raison_sociale, mode: 'insensitive' },
                code_postal: data.code_postal,
              }),
        },
      });

  if (existingEntity) {
    return { entity: null, existingEntity, status: 406, error: 'Entité déjà existante' };
  }

  // un SIRET déjà porté par une entité qui ne reçoit pas de carcasses (CCG, SVI, association de chasse)
  // est une erreur de saisie : on ne crée pas de destinataire en double
  if (data.siret && !isConsommateurFinal) {
    const otherEntity = await prisma.entity.findFirst({
      where: { deleted_at: null, siret: data.siret, type: { not: EntityTypes.CONSOMMATEUR_FINAL } },
    });
    if (otherEntity) {
      return {
        entity: null,
        status: 409,
        error: 'Ce SIRET ne correspond pas à un destinataire de carcasses. Veuillez vérifier le SIRET saisi.',
      };
    }
  }

  // on vérifie que l'email est libre AVANT de créer l'entité, sinon on laisse une entité orpheline
  const existingUser = await prisma.user.findUnique({
    where: {
      email: body.email,
    },
  });

  // le même particulier peut être enregistré par plusieurs chasseurs : chacun a sa propre entité,
  // et son compte (déjà consommateur final) est rattaché à la nouvelle
  const reuseConsommateurFinal =
    isConsommateurFinal &&
    !!existingUser &&
    existingUser.roles.length === 1 &&
    existingUser.roles[0] === UserRoles.CONSOMMATEUR_FINAL;

  // l'email est celui du représentant d'un ou plusieurs destinataires déjà enregistrés
  if (existingUser && existingUser.roles.length > 0 && !reuseConsommateurFinal) {
    const entitiesOfExistingUser = isConsommateurFinal
      ? []
      : await prisma.entity.findMany({
          where: {
            deleted_at: null,
            type: { in: PROFESSIONAL_RECIPIENT_TYPES },
            EntityRelationsWithUsers: {
              some: {
                owner_id: existingUser.id,
                relation: EntityRelationType.CAN_HANDLE_CARCASSES_ON_BEHALF_ENTITY,
                deleted_at: null,
              },
            },
          },
          orderBy: { created_at: 'asc' },
        });
    // saisi avec une autre raison sociale ou une autre adresse (faute de frappe, enseigne…) :
    // Albert dit si c'est l'un d'eux, et on le rattache sans rien révéler
    const sameEntity = await findSameDestinataire(
      {
        raison_sociale: data.raison_sociale!,
        address_ligne_1: data.address_ligne_1 ?? '',
        code_postal: data.code_postal ?? '',
        ville: data.ville ?? '',
        siret: data.siret ?? null,
        qualite_du_destinataire: data.qualite_du_destinataire ?? null,
      },
      entitiesOfExistingUser
    );
    if (sameEntity) {
      return { entity: null, existingEntity: sameEntity, status: 406, error: 'Entité déjà existante' };
    }
    // sinon c'est un autre établissement du même gérant (plusieurs boutiques) : on le crée et son
    // compte le représente. L'entité prend le type du rôle du gérant : un utilisateur n'a qu'un rôle.
    const role = existingUser.roles[0];
    const canRepresentNewEntity =
      entitiesOfExistingUser.length > 0 &&
      existingUser.roles.length === 1 &&
      CIRCUIT_COURT_ROLES.includes(role);
    if (!canRepresentNewEntity) {
      return {
        entity: null,
        status: 409,
        error:
          "Cette adresse email est déjà associée à un compte Zacharie existant. Veuillez utiliser une autre adresse email ou contacter l'utilisateur pour qu'il ajoute lui-même cette entité à son compte.",
      };
    }
    data.type = role as unknown as EntityTypes;

    let createdEntity = await prisma.entity.create({ data });
    createdEntity = await updateOrCreateBrevoCompany(createdEntity);
    await prisma.entityAndUserRelations.create({
      data: {
        owner_id: existingUser.id,
        entity_id: createdEntity.id,
        relation: EntityRelationType.CAN_HANDLE_CARCASSES_ON_BEHALF_ENTITY,
        status: EntityRelationStatus.ADMIN,
      },
    });
    await linkBrevoCompanyToContact(createdEntity, existingUser);
    await inviteUser(existingUser, invitedBy, createdEntity, { destinataire: true });
    await notifyNewEntityForExistingRepresentant(createdEntity, existingUser, entitiesOfExistingUser);
    return { entity: createdEntity, status: 200, error: '' };
  }

  let createdEntity = await prisma.entity.create({ data });

  createdEntity = await updateOrCreateBrevoCompany(createdEntity);

  let ownerUser: User;
  if (reuseConsommateurFinal) {
    ownerUser = existingUser!;
  } else if (!existingUser) {
    ownerUser = await prisma.user.create({
      data: {
        id: await createUserId(),
        email: body.email,
        nom_de_famille: body.nom_de_famille,
        prenom: body.prenom,
        roles: [body.type as unknown as UserRoles],
      },
    });
  } else {
    // l'utilisateur existe mais n'a pas de rôles (compte vide)
    ownerUser = await prisma.user.update({
      where: { id: existingUser.id },
      data: {
        roles: [body.type as unknown as UserRoles],
        nom_de_famille: body.nom_de_famille,
        prenom: body.prenom,
      },
    });
  }

  await prisma.entityAndUserRelations.create({
    data: {
      owner_id: ownerUser.id,
      entity_id: createdEntity.id,
      relation: EntityRelationType.CAN_HANDLE_CARCASSES_ON_BEHALF_ENTITY,
      status: EntityRelationStatus.ADMIN,
    },
  });

  ownerUser = await createBrevoContact(ownerUser, 'USER');
  await linkBrevoCompanyToContact(createdEntity, ownerUser);

  await inviteUser(ownerUser, invitedBy, createdEntity, { destinataire: true });

  // le chasseur n'attend pas la classification par Albert : elle tourne après la réponse,
  // et l'équipe Zacharie est prévenue une fois le type connu
  if (createdEntity.type === EntityTypes.CIRCUIT_COURT && createdEntity.qualite_du_destinataire) {
    void classifyAndNotify(createdEntity, ownerUser);
  } else {
    await notifyNewPartenaire(createdEntity);
  }

  return { entity: createdEntity, status: 200, error: '' };
}

async function notifyNewEntityForExistingRepresentant(
  entity: Entity,
  representant: User,
  otherEntities: Array<Entity>
) {
  await sendEmail({
    emails: ['contact@zacharie.beta.gouv.fr'],
    subject: `Nouvel établissement pour un compte existant, doublon possible`,
    text: [
      `Un nouvel établissement a été pré-enregistré dans Zacharie avec l'adresse email d'un compte existant : ${entity.nom_d_usage} (${entity.address_ligne_1}, ${entity.code_postal} ${entity.ville}, SIRET ${entity.siret ?? 'inconnu'})`,
      `Compte : ${representant.prenom} ${representant.nom_de_famille} (${representant.email})`,
      `Albert ne l'a reconnu parmi aucun des établissements déjà représentés par ce compte :`,
      ...otherEntities.map(
        (other) =>
          `- ${other.nom_d_usage} (${other.address_ligne_1}, ${other.code_postal} ${other.ville}, SIRET ${other.siret ?? 'inconnu'})`
      ),
      `Vérifiez qu'il ne s'agit pas d'un doublon.`,
    ].join('\n\n'),
  });
}

async function notifyNewPartenaire(entity: Entity) {
  await sendEmail({
    emails: ['contact@zacharie.beta.gouv.fr'],
    subject: `Nouveau partenaire pré-enregistré dans Zacharie`,
    text: [
      `Un nouveau partenaire a été pré-enregistré dans Zacharie : ${entity.nom_d_usage}`,
      ...(entity.qualite_du_destinataire
        ? [`Qualité du destinataire saisie par le chasseur : ${entity.qualite_du_destinataire}`]
        : []),
      `Type attribué : ${entity.type}`,
    ].join('\n\n'),
  });
}

// Albert range le destinataire dans une catégorie précise ; en cas de doute il reste CIRCUIT_COURT.
// Le représentant a un seul rôle, toujours égal au type de son entité : on change les deux.
export async function classifyAndNotify(entity: Entity, ownerUser: User) {
  try {
    const type = await classifyDestinataire({
      raisonSociale: entity.raison_sociale ?? '',
      qualiteDuDestinataire: entity.qualite_du_destinataire ?? '',
    });
    let classifiedEntity = entity;
    if (type !== EntityTypes.CIRCUIT_COURT) {
      classifiedEntity = await prisma.entity.update({ where: { id: entity.id }, data: { type } });
      const classifiedUser = await prisma.user.update({
        where: { id: ownerUser.id },
        data: { roles: [type as unknown as UserRoles] },
      });
      await updateBrevoContact(classifiedUser, 'USER');
      classifiedEntity = await updateOrCreateBrevoCompany(classifiedEntity);
    }
    await notifyNewPartenaire(classifiedEntity);
  } catch (error) {
    capture(error as Error, { extra: { entityId: entity.id } });
  }
}
