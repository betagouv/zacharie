import type { User } from '@prisma/client';
import prisma from '~/prisma';

// Le pull delta /carcasse ne renvoie que les carcasses modifiées depuis le dernier pull : quand un
// utilisateur entre dans une entité, les carcasses déjà existantes de l'entité ne lui arrivent jamais ;
// quand il en sort, ses copies locales restent. Chaque écriture d'une relation
// CAN_HANDLE_CARCASSES_ON_BEHALF_ENTITY appelle donc ce helper : chaque appareil qui envoie une version
// inférieure recharge tout son périmètre, une fois.
export async function requestCarcassesReload(userId: User['id']) {
  return prisma.user.update({
    where: { id: userId },
    data: { carcasses_reload_version: { increment: 1 } },
  });
}

// Le périmètre dépend de l'activation du compte : un compte non activé ne lit pas les fiches de ses
// entités, et les autres chasseurs ne lisent pas ses fiches (voir carcasse-access.ts). À chaque
// changement, il recharge son périmètre. À l'activation, ses carcasses sont remises à la date du
// jour : le pull delta les envoie alors aux autres chasseurs (membres de l'asso, premier détenteur…).
export async function onUserActivationChange(previous: Pick<User, 'activated'>, saved: User) {
  if (previous.activated === saved.activated) return;
  await requestCarcassesReload(saved.id);
  if (!saved.activated) return;
  await prisma.carcasse.updateMany({
    where: { examinateur_initial_user_id: saved.id },
    data: { updated_at: new Date() },
  });
}
