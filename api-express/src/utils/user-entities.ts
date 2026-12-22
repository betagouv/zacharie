import { EntityRelationStatus, EntityRelationType, EntityTypes } from '@prisma/client';
import prisma from '~/prisma';
import type { User } from '@prisma/client';

// Entités pour lesquelles l'utilisateur peut manipuler des carcasses. Sert à la fois au périmètre
// de lecture (`getCarcasseAccessWhere`) et au contrôle d'écriture des CarcasseIntermediaire, pour
// que les deux reposent sur exactement la même définition d'appartenance.
// `adminOnly` : seulement les entités dont l'utilisateur est ADMIN (périmètre de l'API v1 au nom d'un
// utilisateur, cf getCarcasseAccessWhereForApiUser).
export async function getUserCarcasseEntityIds(
  userId: User['id'],
  { adminOnly = false }: { adminOnly?: boolean } = {}
): Promise<Array<string>> {
  const relations = await prisma.entityAndUserRelations.findMany({
    where: {
      owner_id: userId,
      relation: EntityRelationType.CAN_HANDLE_CARCASSES_ON_BEHALF_ENTITY,
      status: adminOnly
        ? EntityRelationStatus.ADMIN
        : { in: [EntityRelationStatus.ADMIN, EntityRelationStatus.MEMBER] },
      deleted_at: null,
      // une entité supprimée par l'admin ne donne plus accès à ses carcasses
      EntityRelatedWithUser: { deleted_at: null },
      // un compte pas encore activé ne lit pas les fiches de ses entités, même s'il en est ADMIN
      UserRelatedWithEntity: { activated: true },
    },
    select: { entity_id: true },
  });
  return relations.map((relation) => relation.entity_id);
}

// Le statut d'une relation n'a de sens que pour « traite au nom de » et pour les CCG (ADMIN =
// propriétaire du CCG, MEMBER = y dépose ses carcasses). Une relation « peut transmettre à » vers une
// autre entité est toujours MEMBER.
export function relationStatusIsEditable(relation: EntityRelationType, entityType: EntityTypes): boolean {
  return (
    relation === EntityRelationType.CAN_HANDLE_CARCASSES_ON_BEHALF_ENTITY || entityType === EntityTypes.CCG
  );
}

// CCG dont l'utilisateur est propriétaire (statut ADMIN).
export async function getUserAdminCcgIds(userId: User['id']): Promise<Array<string>> {
  const relations = await prisma.entityAndUserRelations.findMany({
    where: {
      owner_id: userId,
      relation: EntityRelationType.CAN_TRANSMIT_CARCASSES_TO_ENTITY,
      status: EntityRelationStatus.ADMIN,
      deleted_at: null,
      EntityRelatedWithUser: { type: EntityTypes.CCG, deleted_at: null },
      UserRelatedWithEntity: { activated: true },
    },
    select: { entity_id: true },
  });
  return relations.map((relation) => relation.entity_id);
}
