import express from 'express';
import request from 'supertest';
import { describe, test, expect, vi, beforeEach } from 'vitest';
import { ApiKeyApprovalStatus, UserRoles } from '@prisma/client';
import v1Router from '~/controllers/v1/index';
import prisma from '~/prisma';
import { getRequestedUser } from '~/utils/api';

// API v1 — demande d'accès aux données d'un utilisateur. Avant l'approbation, la clé ne doit rien
// apprendre : ni si l'email a un compte, ni si l'utilisateur est habilité à l'examen initial.

const app = express();
app.use(express.json());
app.use('/v1', v1Router);

const upsert = vi.fn();
(prisma.apiKeyApprovalByUserOrEntity as any).upsert = upsert;

const chasseurHabilite = {
  id: 'user-1',
  deleted_at: null as Date | null,
  roles: [UserRoles.CHASSEUR],
  est_forme_a_l_examen_initial: true,
  numero_cfei: 'CFEI-001',
  activated: true,
};

function askApproval(email: string) {
  return request(app)
    .post('/v1/approval-request/user')
    .set('Authorization', 'Bearer test-api-key')
    .send({ email });
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('POST /v1/approval-request/user', () => {
  test('un email inconnu reçoit la même réponse qu’une demande en attente, sans demande créée', async () => {
    vi.mocked(prisma.user.findUnique).mockResolvedValueOnce(null);
    const inconnu = await askApproval('inconnu@example.fr');

    vi.mocked(prisma.user.findUnique).mockResolvedValueOnce(chasseurHabilite as any);
    upsert.mockResolvedValueOnce({ status: ApiKeyApprovalStatus.PENDING });
    const enAttente = await askApproval('chasseur@example.fr');

    expect(inconnu.status).toBe(200);
    expect(inconnu.body).toEqual(enAttente.body);
    expect(inconnu.body.data).toEqual({
      approvalStatus: ApiKeyApprovalStatus.PENDING,
      habilitePourExamenInitial: null,
    });
    expect(upsert).toHaveBeenCalledOnce();
  });

  test('un utilisateur supprimé est traité comme un email inconnu', async () => {
    vi.mocked(prisma.user.findUnique).mockResolvedValueOnce({
      ...chasseurHabilite,
      deleted_at: new Date(),
    } as any);

    const res = await askApproval('supprime@example.fr');

    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({
      approvalStatus: ApiKeyApprovalStatus.PENDING,
      habilitePourExamenInitial: null,
    });
    expect(upsert).not.toHaveBeenCalled();
  });

  test.each([ApiKeyApprovalStatus.PENDING, ApiKeyApprovalStatus.REJECTED])(
    "l'habilitation n'est pas renvoyée tant que la demande est %s",
    async (status) => {
      vi.mocked(prisma.user.findUnique).mockResolvedValueOnce(chasseurHabilite as any);
      upsert.mockResolvedValueOnce({ status });

      const res = await askApproval('chasseur@example.fr');

      expect(res.body.data).toEqual({ approvalStatus: status, habilitePourExamenInitial: null });
    }
  );

  test("l'habilitation est renvoyée une fois la demande approuvée", async () => {
    vi.mocked(prisma.user.findUnique).mockResolvedValueOnce(chasseurHabilite as any);
    upsert.mockResolvedValueOnce({ status: ApiKeyApprovalStatus.APPROVED });

    const res = await askApproval('chasseur@example.fr');

    expect(res.body.data).toEqual({
      approvalStatus: ApiKeyApprovalStatus.APPROVED,
      habilitePourExamenInitial: true,
    });
  });
});

describe('getRequestedUser', () => {
  const apiKey = { id: 'key-1' } as any;

  test('même erreur pour un email inconnu et pour une demande absente, en attente ou rejetée', async () => {
    vi.mocked(prisma.user.findUnique).mockResolvedValueOnce(null);
    const inconnu = await getRequestedUser(apiKey, 'inconnu@example.fr');

    const errors = [inconnu.error];
    for (const approval of [
      null,
      { status: ApiKeyApprovalStatus.PENDING },
      { status: ApiKeyApprovalStatus.REJECTED },
    ]) {
      vi.mocked(prisma.user.findUnique).mockResolvedValueOnce(chasseurHabilite as any);
      vi.mocked(prisma.apiKeyApprovalByUserOrEntity.findFirst).mockResolvedValueOnce(approval as any);
      const result = await getRequestedUser(apiKey, 'chasseur@example.fr');
      expect(result.user).toBeUndefined();
      errors.push(result.error);
    }

    expect(inconnu.error).toBeTruthy();
    expect(new Set(errors).size).toBe(1);
  });
});
