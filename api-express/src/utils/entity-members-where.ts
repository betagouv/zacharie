import type { Prisma } from '@prisma/client';
import { SHOW_ZACHARIE_ADMINS_IN_ENTITIES } from '~/config';

// Les admins Zacharie rattachés à une entité (support, tests) n'en sont pas membres, sauf si
// SHOW_ZACHARIE_ADMINS_IN_ENTITIES est activé (en local).
export function getEntityMembersWhere(): Prisma.EntityAndUserRelationsWhereInput {
  if (SHOW_ZACHARIE_ADMINS_IN_ENTITIES) return {};
  return { UserRelatedWithEntity: { isZacharieAdmin: false } };
}

// Même chose, en gardant toujours la relation de l'utilisateur connecté.
export function getEntityMembersVisibleToUserWhere(userId: string): Prisma.EntityAndUserRelationsWhereInput {
  if (SHOW_ZACHARIE_ADMINS_IN_ENTITIES) return {};
  return { OR: [{ owner_id: userId }, getEntityMembersWhere()] };
}
