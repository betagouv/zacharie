import express from 'express';
import request from 'supertest';
import { describe, test, expect, vi, beforeEach } from 'vitest';
import { EntityRelationStatus, EntityRelationType, EntityTypes, UserRoles } from '@prisma/client';
import trichineRouter from '~/controllers/trichine';
import prisma from '~/prisma';

// Un agent retiré de son service SVI garde son rôle SVI : il ne doit plus pouvoir lire, créer ni
// modifier d'objets trichine tant qu'il ne travaille pour aucun service d'inspection actif.

const app = express();
app.use(express.json());
app.use('/trichine', trichineRouter);

const sviUser = { id: 'user-svi', roles: [UserRoles.SVI], activated: true, isZacharieAdmin: false };

type Methode = 'get' | 'put' | 'post';

const routes: Array<[string, Methode, string, object | undefined]> = [
  ['action', 'put', '/trichine/pool/pool-1', { echantillon_ids: ['ech-1'] }],
  ['création', 'post', '/trichine/ftp', { pool_ids: ['pool-1'], destinataire_entity_id: 'entity-labo' }],
  ['lecture', 'get', '/trichine/pool/P-26-SVI01-0001', undefined],
];

const appel = (method: Methode, url: string, body?: object) => {
  const req = request(app)[method](url).set('x-test-user', JSON.stringify(sviUser));
  return body ? req.send(body) : req;
};

beforeEach(() => {
  vi.clearAllMocks();
});

describe('agent SVI sans service d’inspection actif', () => {
  test.each(routes)('%s (%s %s) → 403', async (_type, method, url, body) => {
    vi.mocked(prisma.entityAndUserRelations.count).mockResolvedValue(0);

    const res = await appel(method, url, body);

    expect(res.status).toBe(403);
    expect(res.body.error).toBe("Aucun service d'inspection associé à votre compte");
    expect(prisma.trichinePool.findUnique).not.toHaveBeenCalled();
    expect(prisma.trichinePool.findMany).not.toHaveBeenCalled();
    expect(prisma.entity.findUnique).not.toHaveBeenCalled();
  });

  test('seule une relation active vers une entité SVI non supprimée compte', async () => {
    vi.mocked(prisma.entityAndUserRelations.count).mockResolvedValue(0);

    await appel('get', '/trichine/pool/P-26-SVI01-0001');

    expect(prisma.entityAndUserRelations.count).toHaveBeenCalledWith({
      where: {
        owner_id: 'user-svi',
        relation: EntityRelationType.CAN_HANDLE_CARCASSES_ON_BEHALF_ENTITY,
        status: { in: [EntityRelationStatus.ADMIN, EntityRelationStatus.MEMBER] },
        deleted_at: null,
        EntityRelatedWithUser: { type: EntityTypes.SVI, deleted_at: null },
      },
    });
  });
});

describe('agent SVI rattaché à son service', () => {
  test.each(routes)('%s (%s %s) → passe le garde', async (_type, method, url, body) => {
    vi.mocked(prisma.entityAndUserRelations.count).mockResolvedValue(1);

    const res = await appel(method, url, body);

    expect(res.status).not.toBe(403);
  });
});
