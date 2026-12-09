import type { Prisma, Entity, EntityTypes, EntityRelationType, EntityRelationStatus } from '@prisma/client';

// Ce qu'un utilisateur non admin reçoit d'une entité (fiches, destinataires, ses propres entités) :
// ni responsable, ni codes internes (certificats, trichine), ni données Brevo/stats
export const entityFicheSelect = {
  id: true,
  type: true,
  raison_sociale: true,
  nom_d_usage: true,
  siret: true,
  numero_ddecpp: true,
  address_ligne_1: true,
  address_ligne_2: true,
  code_postal: true,
  ville: true,
  zacharie_compatible: true,
  // réglages de ses propres entités (ETG, CCG pré-enregistré)
  etg_demande_numero_bon_reception: true,
  ccg_status: true,
  created_at: true,
  updated_at: true,
  deleted_at: true,
} as const;

export type EntityForFiche = Prisma.EntityGetPayload<{
  select: typeof entityFicheSelect;
}>;

export function pickEntityFiche(entity: EntityForFiche): EntityForFiche {
  const picked = {} as Record<string, unknown>;
  for (const key of Object.keys(entityFicheSelect) as Array<keyof EntityForFiche>) {
    picked[key] = entity[key];
  }
  return picked as EntityForFiche;
}

export interface EntityWithUserRelation extends EntityForFiche {
  relation: EntityRelationType;
  relationStatus: EntityRelationStatus | undefined;
}

export interface ETGWithEntityIdsRelated extends Entity {
  entitiesRelated: Array<{
    entity_id: Entity['id'];
    entity_type: Entity['type'];
  }>;
}

export type EntitiesById = Record<Entity['id'], EntityWithUserRelations>;
export type EntitiesByTypeAndId = Record<EntityTypes, EntitiesById>;

export const entityAdminInclude = {
  EntityRelationsWithUsers: {
    select: {
      id: true,
      relation: true,
      status: true,
      owner_id: true,
      entity_id: true,
      UserRelatedWithEntity: {
        select: {
          id: true,
          email: true,
          nom_de_famille: true,
          prenom: true,
          code_postal: true,
          ville: true,
          roles: true,
          // lu par RelationEntityUser pour afficher « En attente de validation »
          activated: true,
        },
      },
    },
  },
} as const;

// Les membres d'une entité, vus par un autre membre (gestion des utilisateurs de l'entreprise,
// de l'association, propriétaire d'un CCG) : nom, email, et compte activé (« En attente de validation »)
export const entityMembersRelationsSelect = {
  id: true,
  relation: true,
  status: true,
  owner_id: true,
  entity_id: true,
  UserRelatedWithEntity: {
    select: {
      id: true,
      email: true,
      nom_de_famille: true,
      prenom: true,
      activated: true,
    },
  },
} as const;

export type EntityForAdmin = Prisma.EntityGetPayload<{
  include: typeof entityAdminInclude;
}>;

export type EntityWithUserRelations = Prisma.EntityGetPayload<{
  include: typeof entityAdminInclude;
}>;
