import { describe, test, expect, vi, beforeEach } from 'vitest';
import prisma from '~/prisma';
import { onUserActivationChange, requestCarcassesReload } from '~/utils/carcasses-reload';

// Chaque écriture d'une EntityAndUserRelations incrémente User.carcasses_reload_version :
// tous les appareils de l'utilisateur rechargent leur périmètre une fois.

beforeEach(() => {
  vi.clearAllMocks();
});

describe('requestCarcassesReload', () => {
  test('incrémente la version de rechargement de l’utilisateur', async () => {
    vi.mocked(prisma.user.update).mockResolvedValue({ id: 'user-1', carcasses_reload_version: 1 } as any);
    const savedUser = await requestCarcassesReload('user-1');
    expect(prisma.user.update).toHaveBeenCalledWith({
      where: { id: 'user-1' },
      data: { carcasses_reload_version: { increment: 1 } },
    });
    expect(savedUser.carcasses_reload_version).toBe(1);
  });
});

// Le périmètre dépend de l'activation du compte (voir carcasse-access.ts) : à chaque changement, le
// compte recharge son périmètre ; à l'activation, ses fiches arrivent chez les autres chasseurs.
describe('onUserActivationChange', () => {
  const user = { id: 'exam-1', activated: true } as any;

  test("à l'activation : rechargement de son périmètre et ses carcasses repartent dans le pull delta", async () => {
    await onUserActivationChange({ activated: false }, user);

    expect(prisma.user.update).toHaveBeenCalledWith({
      where: { id: 'exam-1' },
      data: { carcasses_reload_version: { increment: 1 } },
    });
    expect(prisma.carcasse.updateMany).toHaveBeenCalledWith({
      where: { examinateur_initial_user_id: 'exam-1' },
      data: { updated_at: expect.any(Date) },
    });
  });

  test('à la désactivation : rechargement de son périmètre seulement', async () => {
    await onUserActivationChange({ activated: true }, { ...user, activated: false });

    expect(prisma.user.update).toHaveBeenCalledOnce();
    expect(prisma.carcasse.updateMany).not.toHaveBeenCalled();
  });

  test('sans changement : rien', async () => {
    await onUserActivationChange({ activated: true }, user);

    expect(prisma.user.update).not.toHaveBeenCalled();
    expect(prisma.carcasse.updateMany).not.toHaveBeenCalled();
  });
});
