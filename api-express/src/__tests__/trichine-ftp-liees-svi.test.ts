import express from 'express';
import request from 'supertest';
import { describe, test, expect, vi, beforeEach } from 'vitest';
import { UserRoles } from '@prisma/client';
import trichineRouter from '~/controllers/trichine';
import prisma from '~/prisma';

// Un pool douteux porte aussi la FTP de confirmation LVD → LNR, créée par le laboratoire.
// Le SVI ne reçoit des FTP liées à ses pools que les champs que ses écrans lisent, dans l'ordre
// où elles ont été rattachées au pool.

const app = express();
app.use(express.json());
app.use('/trichine', trichineRouter);

const sviUser = { id: 'user-svi', roles: [UserRoles.SVI], activated: true, isZacharieAdmin: false };

const get = (path: string) => request(app).get(path).set('x-test-user', JSON.stringify(sviUser));

// Vue carcasse : numéro, statut d'envoi, suppression ; la liste des pools sait en plus repérer la FTP LNR
const ftpLieeAttendue = {
  select: {
    TrichineFTP: {
      select: { numero_fiche: true, statut_logistique: true, deleted_at: true },
    },
  },
  orderBy: { date_ajout: 'asc' },
};

const ftpLieeListeAttendue = {
  select: {
    TrichineFTP: {
      select: {
        numero_fiche: true,
        statut_logistique: true,
        deleted_at: true,
        DestinataireEntity: { select: { is_lnr: true } },
      },
    },
  },
  orderBy: { date_ajout: 'asc' },
};

// Pages de détail : en plus, la date d'envoi, le laboratoire destinataire et la seule référence interne
// du service de l'agent (pas celles du laboratoire ni du LNR)
const ftpLieeDetailAttendue = {
  select: {
    TrichineFTP: {
      select: {
        id: true,
        numero_fiche: true,
        statut_logistique: true,
        deleted_at: true,
        date_envoi: true,
        DestinataireEntity: { select: { nom_d_usage: true, raison_sociale: true, is_lnr: true } },
        Aliases: expect.objectContaining({ where: { entity_id: { in: ['svi-1'] } } }),
      },
    },
  },
  orderBy: { date_ajout: 'asc' },
};

const premierAppel = (mock: unknown) => (vi.mocked(mock as () => unknown).mock.calls[0] as Array<any>)[0];

beforeEach(() => {
  vi.clearAllMocks();
  // L'agent travaille pour le service d'inspection svi-1
  vi.mocked(prisma.entityAndUserRelations.count).mockResolvedValue(1);
  vi.mocked(prisma.entityAndUserRelations.findMany).mockResolvedValue([
    { entity_id: 'svi-1', owner_id: 'user-svi' },
  ] as never);
});

describe('FTP liées aux pools du SVI', () => {
  test('GET /trichine/pool/:reference', async () => {
    vi.mocked(prisma.trichinePool.findUnique).mockResolvedValue(null);

    await get('/trichine/pool/P-26-SVI01-0001');

    expect(premierAppel(prisma.trichinePool.findUnique).include.TrichinePoolFTPs).toEqual(
      ftpLieeDetailAttendue
    );
  });

  test('GET /trichine/echantillon/:reference', async () => {
    vi.mocked(prisma.trichineEchantillon.findUnique).mockResolvedValue(null);

    await get('/trichine/echantillon/E-26-SVI01-0001');

    expect(
      premierAppel(prisma.trichineEchantillon.findUnique).include.TrichinePool.include.TrichinePoolFTPs
    ).toEqual(ftpLieeDetailAttendue);
  });

  test('GET /trichine/pools', async () => {
    vi.mocked(prisma.trichinePool.findMany).mockResolvedValue([]);

    const res = await get('/trichine/pools');

    expect(res.status).toBe(200);
    expect(premierAppel(prisma.trichinePool.findMany).include.TrichinePoolFTPs).toEqual(ftpLieeListeAttendue);
  });

  test('GET /trichine/carcasse/:zacharie_carcasse_id', async () => {
    vi.mocked(prisma.carcasse.findUnique).mockResolvedValue(null);

    await get('/trichine/carcasse/ZC-1');

    expect(
      premierAppel(prisma.carcasse.findUnique).select.TrichineEchantillons.include.TrichinePool.include
        .TrichinePoolFTPs
    ).toEqual(ftpLieeAttendue);
  });
});
