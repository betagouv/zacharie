import { describe, test, expect, vi, beforeAll, afterAll } from 'vitest';
import prismaClient from '~/prisma';
import { recordCarcasseLecture } from '~/utils/record-carcasse-lecture';

// Écrit dans une vraie base (VITEST_DB_URL, cf carcasse-scope.db.test.ts) : vérifie le SQL de l'accusé
// d'envoi, sauté en local sans base jetable.
const VITEST_DB_URL = process.env.VITEST_DB_URL;

vi.mock('~/prisma', async () => {
  const { PrismaClient: Client } = await vi.importActual<typeof import('@prisma/client')>('@prisma/client');
  if (!process.env.VITEST_DB_URL) return { default: new Client() };
  const url = new URL(process.env.VITEST_DB_URL);
  url.searchParams.set('connection_limit', '1');
  return { default: new Client({ datasourceUrl: url.toString() }) };
});

const userId = 'lecture-db-test-user';
const lectures = () =>
  prismaClient.carcasseLecture.findMany({
    where: { user_id: userId },
    orderBy: { zacharie_carcasse_id: 'asc' },
  });

describe.skipIf(!VITEST_DB_URL)('accusé d’envoi des carcasses sur une vraie base', () => {
  beforeAll(async () => {
    await prismaClient.carcasseLecture.deleteMany({ where: { user_id: userId } });
  });
  afterAll(async () => {
    await prismaClient.carcasseLecture.deleteMany({ where: { user_id: userId } });
    await prismaClient.$disconnect();
  });

  test('une ligne par carcasse, la version envoyée en UTC, puis mise à jour au pull suivant', async () => {
    const v1 = new Date('2026-11-17T05:59:33.101Z');
    const v2 = new Date('2026-11-20T17:13:52.906Z');
    await recordCarcasseLecture(
      userId,
      [
        { zacharie_carcasse_id: 'A', updated_at: v1 },
        { zacharie_carcasse_id: 'B', updated_at: v1 },
      ],
      { appversion: 'build-1', platform: 'web' }
    );
    let rows = await lectures();
    expect(
      rows.map((r) => [r.zacharie_carcasse_id, r.carcasse_updated_at.toISOString(), r.app_version])
    ).toEqual([
      ['A', v1.toISOString(), 'build-1'],
      ['B', v1.toISOString(), 'build-1'],
    ]);
    expect(Math.abs(rows[0].downloaded_at.getTime() - Date.now())).toBeLessThan(60_000);

    await recordCarcasseLecture(userId, [{ zacharie_carcasse_id: 'A', updated_at: v2 }], {
      appversion: 'build-2',
      platform: 'native',
    });
    rows = await lectures();
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ zacharie_carcasse_id: 'A', app_version: 'build-2', platform: 'native' });
    expect(rows[0].carcasse_updated_at.toISOString()).toBe(v2.toISOString());
    expect(rows[1].carcasse_updated_at.toISOString()).toBe(v1.toISOString());
  });
});
