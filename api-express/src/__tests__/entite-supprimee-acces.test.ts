import { describe, test, expect, vi, beforeEach } from 'vitest';
import { ApiKeyApprovalStatus } from '@prisma/client';
import prisma from '~/prisma';
import { getUserCarcasseEntityIds } from '~/utils/user-entities';
import { getDedicatedEntityLinkedToApiKey } from '~/utils/api';

// Une entité supprimée par l'admin (soft delete) ne donne plus accès à ses carcasses et fiches,
// ni à ses membres, ni à sa clé API dédiée.

vi.unmock('~/utils/api');

beforeEach(() => {
  vi.clearAllMocks();
});

describe('getUserCarcasseEntityIds', () => {
  test("n'interroge que les relations actives vers des entités non supprimées", async () => {
    vi.mocked(prisma.entityAndUserRelations.findMany).mockResolvedValueOnce([]);

    await getUserCarcasseEntityIds('user-1');

    const where = vi.mocked(prisma.entityAndUserRelations.findMany).mock.calls[0][0]!.where as any;
    expect(where.deleted_at).toBeNull();
    expect(where.EntityRelatedWithUser).toEqual({ deleted_at: null });
  });
});

describe('getDedicatedEntityLinkedToApiKey', () => {
  const apiKey = { id: 'key-1', dedicated_to_entity_id: 'etg-1' } as any;

  function approvalFor(entity: Record<string, unknown>) {
    return [{ status: ApiKeyApprovalStatus.APPROVED, Entity: entity, User: null }] as any;
  }

  test("renvoie l'entité dédiée active", async () => {
    vi.mocked(prisma.apiKeyApprovalByUserOrEntity.findMany).mockResolvedValueOnce(
      approvalFor({ id: 'etg-1', deleted_at: null })
    );

    expect(await getDedicatedEntityLinkedToApiKey(apiKey)).toMatchObject({ id: 'etg-1' });
  });

  test("ne renvoie pas l'entité dédiée supprimée", async () => {
    vi.mocked(prisma.apiKeyApprovalByUserOrEntity.findMany).mockResolvedValueOnce(
      approvalFor({ id: 'etg-1', deleted_at: new Date() })
    );

    expect(await getDedicatedEntityLinkedToApiKey(apiKey)).toBeNull();
  });
});
