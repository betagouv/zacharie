import { describe, test, expect, vi, beforeEach } from 'vitest';
import { ApiKeyApprovalStatus } from '@prisma/client';
import prisma from '~/prisma';
import { getRequestedUser } from '~/utils/api';

// API v1 au nom d'un utilisateur : un utilisateur supprimé ne partage plus ses données,
// même s'il avait approuvé l'accès de la clé avant sa suppression.

vi.unmock('~/utils/api');

const apiKey = { id: 'key-1' } as any;

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(prisma.apiKeyApprovalByUserOrEntity.findFirst).mockResolvedValue({
    status: ApiKeyApprovalStatus.APPROVED,
  } as any);
});

describe('getRequestedUser', () => {
  test("renvoie l'utilisateur actif qui a approuvé l'accès", async () => {
    vi.mocked(prisma.user.findUnique).mockResolvedValueOnce({ id: 'user-1', deleted_at: null } as any);

    const { user, error } = await getRequestedUser(apiKey, 'chasseur@example.fr');

    expect(error).toBeUndefined();
    expect(user).toMatchObject({ id: 'user-1' });
  });

  test("refuse l'utilisateur supprimé, même avec un accès approuvé", async () => {
    vi.mocked(prisma.user.findUnique).mockResolvedValueOnce({ id: 'user-1', deleted_at: new Date() } as any);

    const { user, error } = await getRequestedUser(apiKey, 'chasseur@example.fr');

    expect(user).toBeUndefined();
    expect(error).toBeTruthy();
  });
});
