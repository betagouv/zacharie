import { EntityTypes } from '@prisma/client';
import type { User } from '@prisma/client';
import prisma from '~/prisma';
import { capture } from '~/third-parties/sentry';
import { SyncRejectedError } from '~/utils/sync-errors';
import { isAllowedPremierDetenteurUserId } from '~/utils/premier-detenteur-user-id';

// Tant que son compte n'est pas validé (CFEI auto-déclaré), un examinateur initial ne désigne que le
// premier détenteur de sa fiche : lui-même, un chasseur qu'il a ajouté par son email, ou une
// association de chasse (entité PREMIER_DETENTEUR). Sinon il ferait envoyer par Zacharie un email
// « X vous a attribué la fiche » aux membres de n'importe quelle entité (ETG, collecteur…).
// L'application n'envoie jamais autre chose : un refus signale une requête forgée, remontée à Sentry.
export async function assertCanDesignateBeforeActivation({
  user,
  userId,
  entityId,
  currentUserIds,
  currentEntityIds,
  context,
}: {
  user: User;
  userId?: string | null;
  entityId?: string | null;
  currentUserIds: Array<string | null | undefined>;
  currentEntityIds: Array<string | null | undefined>;
  context: Record<string, unknown>;
}): Promise<void> {
  if (user.activated) return;
  const isAllowedUser = await isAllowedPremierDetenteurUserId(userId, currentUserIds, user);
  let isAllowedEntity = true;
  if (entityId && !currentEntityIds.includes(entityId)) {
    const entity = await prisma.entity.findUnique({ where: { id: entityId }, select: { type: true } });
    isAllowedEntity = entity?.type === EntityTypes.PREMIER_DETENTEUR;
  }
  if (isAllowedUser && isAllowedEntity) return;
  capture(new Error('Compte non validé : désignation hors premier détenteur refusée'), {
    extra: { ...context, designatedUserId: userId, designatedEntityId: entityId },
    user,
  });
  throw new SyncRejectedError('Votre compte doit être validé pour choisir ce destinataire');
}
