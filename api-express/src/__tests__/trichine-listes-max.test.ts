import express from 'express';
import request from 'supertest';
import { describe, test, expect, vi, beforeEach } from 'vitest';
import { UserRoles } from '@prisma/client';
import trichineRouter from '~/controllers/trichine';
import prisma from '~/prisma';

// Les listes d'ids des pools et des FTP sont bornées à 200 : au-delà, la requête est refusée
// avant toute lecture en base.

const app = express();
app.use(express.json());
app.use('/trichine', trichineRouter);

const sviUser = { id: 'user-svi', roles: [UserRoles.SVI], activated: true, isZacharieAdmin: false };
const ids = (count: number) => Array.from({ length: count }, (_, index) => `id-${index}`);

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(prisma.entityAndUserRelations.count).mockResolvedValue(1);
});

describe('listes d’ids trichine bornées à 200', () => {
  test.each([
    ['post', '/trichine/pool', { echantillon_ids: ids(201) }],
    ['put', '/trichine/pool/pool-1', { echantillon_ids: ids(201) }],
    ['post', '/trichine/ftp', { pool_ids: ids(201), destinataire_entity_id: 'entity-labo' }],
    ['put', '/trichine/ftp/ftp-1', { pool_ids: ids(201) }],
  ] as const)('%s %s avec 201 ids → 400', async (method, url, body) => {
    const res = await request(app)[method](url).set('x-test-user', JSON.stringify(sviUser)).send(body);

    expect(res.status).toBe(400);
    expect(prisma.trichineEchantillon.findMany).not.toHaveBeenCalled();
    expect(prisma.trichinePool.findMany).not.toHaveBeenCalled();
    expect(prisma.trichinePool.findUnique).not.toHaveBeenCalled();
    expect(prisma.trichineFTP.findUnique).not.toHaveBeenCalled();
    expect(prisma.entity.findUnique).not.toHaveBeenCalled();
  });
});
