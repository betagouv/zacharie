import express from 'express';
import request from 'supertest';
import { describe, test, expect, vi, beforeEach } from 'vitest';
import { TrichineResultatAnalyse, TrichineStatutLogistiqueFTP, UserRoles } from '@prisma/client';

// Un laboratoire qui rend un résultat (saisie, import LIMS) ou refuse un pool sur une FTP pas
// encore réceptionnée la réceptionne implicitement : même passage ENVOYEE → RECUE et même date de
// réception sur les pools qu'une réception manuelle, sans l'email « Prélèvements réceptionnés ».

vi.mock('~/third-parties/sentry', () => ({ capture: vi.fn() }));
vi.mock('~/utils/trichine', async (importOriginal) => ({
  ...(await importOriginal<typeof import('~/utils/trichine')>()),
  logTrichineStatutChange: vi.fn().mockResolvedValue(undefined),
  getFtpEmitterUsers: vi.fn().mockResolvedValue([]),
  getUsersWorkingForEntity: vi.fn().mockResolvedValue([]),
  notifyTrichineUsers: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('~/utils/trichine-status', async (importOriginal) => ({
  ...(await importOriginal<typeof import('~/utils/trichine-status')>()),
  recomputePoolAndLinkedFTPs: vi.fn().mockResolvedValue(undefined),
  recomputeFTPTrichine: vi.fn().mockResolvedValue(undefined),
}));

import prisma from '~/prisma';
import laboratoireRouter from '~/controllers/laboratoire';
import trichineRouter from '~/controllers/trichine';
import { logTrichineStatutChange, notifyTrichineUsers } from '~/utils/trichine';
import { receptionnerFtp } from '~/utils/trichine-reception';

const app = express();
app.use(express.json());
app.use('/laboratoire', laboratoireRouter);
app.use('/trichine', trichineRouter);

const laboUser = { id: 'user-labo', roles: [UserRoles.LABORATOIRE], activated: true, isZacharieAdmin: false };
const sviUser = { id: 'user-svi', roles: [UserRoles.SVI], activated: true, isZacharieAdmin: false };

const ftpEnvoyee = {
  id: 'ftp-1',
  numero_fiche: 'F-26-SVI01-0012',
  deleted_at: null as Date | null,
  statut_logistique: TrichineStatutLogistiqueFTP.ENVOYEE as TrichineStatutLogistiqueFTP,
  destinataire_entity_id: 'lvd-1',
  expediteur_user_id: 'user-svi',
  expediteur_entity_id: 'svi-1',
  ftp_parent_id: null as string | null,
  DestinataireEntity: { id: 'lvd-1', is_lnr: false },
};

const pool = (id: string, reference: string) => ({
  id,
  reference_pool: reference,
  deleted_at: null as Date | null,
  resultat_analyse: null as TrichineResultatAnalyse | null,
  nombre_larves_lvd: null as number | null,
  nombre_larves_lnr: null as number | null,
  date_debut_analyse: null as Date | null,
  commentaire: null as string | null,
  TrichineEchantillons: [] as Array<never>,
  Aliases: [] as Array<{ reference: string }>,
  TrichinePoolFTPs: [{ TrichineFTP: ftpEnvoyee }],
});

// La base : la FTP ne passe en RECUE qu'une fois, tant qu'elle est ENVOYEE
let statutEnBase: TrichineStatutLogistiqueFTP;

const receptionsFtp = () =>
  vi
    .mocked(logTrichineStatutChange)
    .mock.calls.filter(([log]) => log.objetType === 'FTP' && log.nouveauStatut === 'RECUE');

beforeEach(() => {
  vi.clearAllMocks();
  statutEnBase = TrichineStatutLogistiqueFTP.ENVOYEE;
  vi.mocked(prisma.trichineFTP.updateMany).mockImplementation((async ({ where }: any) => {
    if (where.statut_logistique !== statutEnBase) return { count: 0 };
    statutEnBase = TrichineStatutLogistiqueFTP.RECUE;
    return { count: 1 };
  }) as never);
  vi.mocked(prisma.trichinePoolFTP.findMany).mockResolvedValue([
    { pool_id: 'pool-1' },
    { pool_id: 'pool-2' },
  ] as never);
  vi.mocked(prisma.trichinePool.update).mockResolvedValue({} as never);
  vi.mocked(prisma.trichinePool.findUnique).mockResolvedValue(pool('pool-1', 'P-26-SVI01-0045') as never);
  vi.mocked(prisma.entityAndUserRelations.findMany).mockResolvedValue([
    { EntityRelatedWithUser: { id: 'lvd-1', is_lnr: false } },
  ] as never);
});

describe('receptionnerFtp', () => {
  test('passe une FTP envoyée en RECUE et date la réception de ses pools', async () => {
    const dateReception = new Date('2026-12-08T10:00:00Z');

    const receptionnee = await receptionnerFtp({ ftpId: 'ftp-1', userId: 'user-labo', dateReception });

    expect(receptionnee).toBe(true);
    expect(prisma.trichineFTP.updateMany).toHaveBeenCalledWith({
      where: { id: 'ftp-1', deleted_at: null, statut_logistique: TrichineStatutLogistiqueFTP.ENVOYEE },
      data: { statut_logistique: TrichineStatutLogistiqueFTP.RECUE },
    });
    expect(receptionsFtp()).toHaveLength(1);
    expect(prisma.trichinePool.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ['pool-1', 'pool-2'] }, date_reception: null },
      data: { date_reception: dateReception },
    });
  });

  test('ne fait rien sur une FTP qui n’est plus envoyée', async () => {
    statutEnBase = TrichineStatutLogistiqueFTP.RECUE;

    const receptionnee = await receptionnerFtp({ ftpId: 'ftp-1', userId: 'user-labo' });

    expect(receptionnee).toBe(false);
    expect(receptionsFtp()).toHaveLength(0);
    expect(prisma.trichinePool.updateMany).not.toHaveBeenCalled();
  });
});

describe('saisie d’un résultat sur une FTP envoyée', () => {
  const saisir = (body: object) =>
    request(app)
      .post('/laboratoire/pool/pool-1/resultat')
      .set('x-test-user', JSON.stringify(laboUser))
      .send(body);

  test('réceptionne la FTP avant d’appliquer le résultat, sans email de réception', async () => {
    const res = await saisir({ resultat_analyse: TrichineResultatAnalyse.NEGATIF });

    expect(res.status).toBe(200);
    expect(statutEnBase).toBe(TrichineStatutLogistiqueFTP.RECUE);
    expect(receptionsFtp()).toHaveLength(1);
    // La réception précède le résultat : le recalcul qui suit peut clôturer la FTP
    const ordreReception = vi.mocked(prisma.trichineFTP.updateMany).mock.invocationCallOrder[0];
    const ordreResultat = vi.mocked(prisma.trichinePool.update).mock.invocationCallOrder[0];
    expect(ordreReception).toBeLessThan(ordreResultat);
    const actions = vi.mocked(notifyTrichineUsers).mock.calls.map(([n]) => n.notificationLogAction);
    expect(actions).toEqual(['TRICHINE_RESULTAT_P-26-SVI01-0045_NEGATIF']);
  });

  test('un résultat refusé ne réceptionne pas la FTP', async () => {
    const res = await saisir({ resultat_analyse: TrichineResultatAnalyse.POSITIF });

    expect(res.status).toBe(400);
    expect(prisma.trichineFTP.updateMany).not.toHaveBeenCalled();
  });
});

test('refuser un pool d’une FTP envoyée la réceptionne', async () => {
  const res = await request(app)
    .post('/laboratoire/pool/pool-1/refuser')
    .set('x-test-user', JSON.stringify(laboUser))
    .send({ raison_refus: 'Colis arrivé décongelé' });

  expect(res.status).toBe(200);
  expect(statutEnBase).toBe(TrichineStatutLogistiqueFTP.RECUE);
  const actions = vi.mocked(notifyTrichineUsers).mock.calls.map(([n]) => n.notificationLogAction);
  expect(actions).toEqual(['TRICHINE_POOL_REFUSE_P-26-SVI01-0045']);
});

test('l’import de deux pools d’une même FTP envoyée ne la réceptionne qu’une fois', async () => {
  vi.mocked(prisma.trichinePool.findMany).mockResolvedValue([
    pool('pool-1', 'P-26-SVI01-0045'),
    pool('pool-2', 'P-26-SVI01-0046'),
  ] as never);

  const res = await request(app)
    .post('/laboratoire/results/import')
    .set('x-test-user', JSON.stringify(laboUser))
    .send({
      rows: [
        { reference_pool: 'P-26-SVI01-0045', resultat_analyse: TrichineResultatAnalyse.NEGATIF },
        { reference_pool: 'P-26-SVI01-0046', resultat_analyse: TrichineResultatAnalyse.NEGATIF },
      ],
    });

  expect(res.body.data).toMatchObject({ applied: 2, errors: 0 });
  expect(receptionsFtp()).toHaveLength(1);
  expect(prisma.trichinePool.updateMany).toHaveBeenCalledTimes(1);
});

test('le SVI ne peut plus annuler une FTP réceptionnée implicitement', async () => {
  vi.mocked(prisma.trichineFTP.findUnique).mockResolvedValue({
    ...ftpEnvoyee,
    statut_logistique: TrichineStatutLogistiqueFTP.RECUE,
    TrichinePoolFTPs: [{ pool_id: 'pool-1' }],
  } as never);

  const res = await request(app)
    .post('/trichine/ftp/ftp-1/annuler')
    .set('x-test-user', JSON.stringify(sviUser))
    .send({ raison_annulation: 'Erreur de destinataire' });

  expect(res.status).toBe(400);
  expect(res.body.error).toBe(
    'Le laboratoire a déjà pris en charge cette FTP, elle ne peut plus être annulée'
  );
  expect(prisma.trichineFTP.update).not.toHaveBeenCalled();
});
