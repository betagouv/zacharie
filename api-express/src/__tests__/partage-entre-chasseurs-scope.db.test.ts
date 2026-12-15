import { PrismaClient, UserRoles } from '@prisma/client';
import type { User } from '@prisma/client';
import { describe, test, expect, vi, beforeAll, afterAll } from 'vitest';
import prismaClient from '~/prisma';
import {
  findScopeCarcassesPage,
  getPartageEntreChasseursAccessWhere,
  getPartageEntreChasseursScopeBranches,
} from '~/utils/carcasse-access';

// La branche « partage entre chasseurs » du pull, en SQL brut (index GIN), doit renvoyer les mêmes
// carcasses que sa condition Prisma. Sauté en local sans VITEST_DB_URL (cf carcasse-scope.db.test.ts).
const VITEST_DB_URL = process.env.VITEST_DB_URL;

vi.mock('~/prisma', async () => {
  const { PrismaClient: Client } = await vi.importActual<typeof import('@prisma/client')>('@prisma/client');
  if (!process.env.VITEST_DB_URL) return { default: new Client() };
  return { default: new Client({ datasourceUrl: process.env.VITEST_DB_URL }) };
});

const PREFIX = 'partage-db-test-';
const id = (suffix: string) => `${PREFIX}${suffix}`;

const chasseur = { id: id('chasseur'), email: 'Ami@Example.fr', roles: [UserRoles.CHASSEUR] } as User;
const etg = { id: id('etg'), email: 'ami@example.fr', roles: [UserRoles.ETG] } as User;

const ROWS: Record<string, Array<string>> = {
  'partagee-avec-ami': ['ami@example.fr', 'autre@example.fr'],
  'partagee-sans-ami': ['autre@example.fr'],
  'pas-partagee': [],
};

describe.skipIf(!VITEST_DB_URL)('partage entre chasseurs : périmètre en SQL brut sur une vraie base', () => {
  const prisma = prismaClient as unknown as PrismaClient;

  async function cleanup() {
    await prisma.carcasse.deleteMany({ where: { fei_numero: { startsWith: PREFIX } } });
    await prisma.fei.deleteMany({ where: { numero: { startsWith: PREFIX } } });
    await prisma.user.deleteMany({ where: { id: { startsWith: PREFIX } } });
  }

  beforeAll(async () => {
    await cleanup();
    await prisma.user.create({ data: { id: id('pd'), email: `${id('pd')}@example.fr` } });
    await prisma.fei.create({ data: { numero: id('FEI'), created_by_user_id: id('pd') } });
    for (const [suffix, emails] of Object.entries(ROWS)) {
      await prisma.carcasse.create({
        data: {
          zacharie_carcasse_id: id(suffix),
          numero_bracelet: suffix,
          fei_numero: id('FEI'),
          partage_entre_chasseurs_at: emails.length ? new Date() : null,
          partage_entre_chasseurs_emails: emails,
        },
      });
    }
  });

  afterAll(async () => {
    await cleanup();
    await prisma.$disconnect();
  });

  test('le chasseur lit seulement les carcasses partagées avec son email, quelle que soit la casse', async () => {
    const { carcasses } = await findScopeCarcassesPage({
      branches: getPartageEntreChasseursScopeBranches(chasseur),
      includeDeleted: false,
      afterDate: undefined,
      cursor: undefined,
      limit: 100,
    });
    const fromRawSql = carcasses
      .map((carcasse) => carcasse.zacharie_carcasse_id)
      .filter((carcasseId) => carcasseId.startsWith(PREFIX));
    const fromPrisma = await prisma.carcasse.findMany({
      where: { ...getPartageEntreChasseursAccessWhere(chasseur)!, fei_numero: id('FEI') },
      select: { zacharie_carcasse_id: true },
    });
    expect(fromRawSql).toEqual([id('partagee-avec-ami')]);
    expect(fromPrisma.map((carcasse) => carcasse.zacharie_carcasse_id)).toEqual(fromRawSql);
  });

  test("un compte qui n'est pas chasseur n'a pas cette branche", () => {
    expect(getPartageEntreChasseursAccessWhere(etg)).toBeNull();
    expect(getPartageEntreChasseursScopeBranches(etg)).toEqual([]);
  });
});
