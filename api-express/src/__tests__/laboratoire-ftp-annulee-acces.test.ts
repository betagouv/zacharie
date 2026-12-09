import express from 'express';
import request from 'supertest';
import { describe, test, expect, vi, beforeEach } from 'vitest';
import {
  EntityTypes,
  TrichineResultatAnalyse,
  TrichineStatutAnalyse,
  TrichineStatutLogistiqueFTP,
  UserRoles,
} from '@prisma/client';
import laboratoireRouter from '~/controllers/laboratoire';
import trichineAliasRouter from '~/controllers/trichine-alias';
import prisma from '~/prisma';

// Un laboratoire ne voit que ce qui lui a été transmis :
// - le détail d'un pool ne liste que les fiches que le laboratoire peut ouvrir, sans leurs contacts ;
// - une fiche annulée libère ses pools vers un autre laboratoire : celui de la fiche annulée garde
//   l'en-tête de la fiche, mais plus l'accès aux pools ni à ce que le laboratoire suivant en a fait.

vi.mock('~/third-parties/sentry', () => ({ capture: vi.fn() }));

const app = express();
app.use(express.json());
app.use('/laboratoire', laboratoireRouter);
app.use('/trichine-alias', trichineAliasRouter);

const laboUser = { id: 'user-labo', roles: [UserRoles.LABORATOIRE], activated: true, isZacharieAdmin: false };

// Sert à guardLabo (EntityRelatedWithUser) comme à aliasEntityIdsForUser (entity_id)
const connecterLabo = (entityId: string, isLnr = false) =>
  vi
    .mocked(prisma.entityAndUserRelations.findMany)
    .mockResolvedValue([
      { entity_id: entityId, owner_id: laboUser.id, EntityRelatedWithUser: { id: entityId, is_lnr: isLnr } },
    ] as never);

const get = (path: string) => request(app).get(path).set('x-test-user', JSON.stringify(laboUser));

const ftp = (
  id: string,
  {
    destinataire,
    expediteurEntity = 'svi-1',
    email,
    statut = TrichineStatutLogistiqueFTP.RECUE,
    isLnr = false,
  }: {
    destinataire: string;
    expediteurEntity?: string;
    email: string;
    statut?: TrichineStatutLogistiqueFTP;
    isLnr?: boolean;
  }
) => ({
  id,
  numero_fiche: `F-26-${id}`,
  deleted_at: null as Date | null,
  statut_logistique: statut,
  destinataire_entity_id: destinataire,
  expediteur_entity_id: expediteurEntity,
  expediteur_user_id: `user-${id}`,
  commentaire: `commentaire ${id}`,
  mode_transport: `transport ${id}`,
  raison_annulation: statut === TrichineStatutLogistiqueFTP.ANNULEE ? 'Erreur de destinataire' : null,
  ExpediteurUser: { prenom: 'A', nom_de_famille: 'B', email, telephone: '0600000000' },
  ExpediteurEntity: {
    nom_d_usage: 'Exp',
    raison_sociale: 'Exp',
    address_ligne_1: '1 rue',
    code_postal: '03000',
    ville: 'Moulins',
  },
  DestinataireEntity: {
    id: destinataire,
    is_lnr: isLnr,
    nom_d_usage: destinataire,
    raison_sociale: destinataire,
  },
});

const alias = (entityId: string, type: EntityTypes, reference: string) => ({
  id: `alias-${entityId}`,
  reference,
  entity_id: entityId,
  Entity: { id: entityId, type, nom_d_usage: entityId, raison_sociale: entityId },
});

const document = { id: 'doc-lvd-2', type: 'RAPPORT_ANALYSE', fichier_url: 'rapport.pdf' };

const echantillon = {
  id: 'ech-1',
  reference_echantillon: 'E-26-SVI01-0001',
  statut: TrichineStatutAnalyse.ANALYSES_TERMINEES,
  resultat_analyse: TrichineResultatAnalyse.POSITIF,
  Carcasse: {
    numero_bracelet: 'B1',
    espece: 'Sanglier',
    date_mise_a_mort: null as Date | null,
    Fei: { commune_mise_a_mort: 'X' },
  },
  Documents: [document],
  Aliases: [alias('lvd-2', EntityTypes.LABORATOIRE, 'REF-LVD2-ECH')],
};

// Pool analysé par le LVD 2 après l'annulation de la fiche qui l'adressait au LVD 1
const poolAnalyse = (liens: Array<ReturnType<typeof ftp>>) => ({
  id: 'pool-1',
  reference_pool: 'P-26-SVI01-0045',
  deleted_at: null as Date | null,
  statut: TrichineStatutAnalyse.ANALYSES_TERMINEES,
  date_reception: new Date('2026-11-02'),
  date_debut_analyse: new Date('2026-11-03'),
  date_fin_analyse: new Date('2026-11-04'),
  resultat_analyse: TrichineResultatAnalyse.POSITIF,
  parasite_identifie: 'Trichinella spiralis',
  nombre_larves_lvd: 3,
  nombre_larves_lnr: 4,
  refus_par_user_id: null as string | null,
  raison_refus: 'raison du LVD 2',
  commentaire: 'commentaire du LVD 2',
  TrichineEchantillons: [echantillon],
  EchantillonsRetires: [{ ...echantillon, id: 'ech-retire' }],
  Documents: [document],
  Aliases: [
    alias('svi-1', EntityTypes.SVI, 'REF-SVI'),
    alias('lvd-1', EntityTypes.LABORATOIRE, 'REF-LVD1'),
    alias('lvd-2', EntityTypes.LABORATOIRE, 'REF-LVD2'),
  ],
  PoolParent: null as { reference_pool: string } | null,
  TrichinePoolFTPs: liens.map((TrichineFTP) => ({ TrichineFTP })),
});

const ftpAnnuleeLvd1 = ftp('annulee', {
  destinataire: 'lvd-1',
  email: 'svi-annulee@example.fr',
  statut: TrichineStatutLogistiqueFTP.ANNULEE,
});
const ftpLvd2 = ftp('lvd2', { destinataire: 'lvd-2', email: 'svi-lvd2@example.fr' });

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(prisma.trichineHistoriqueStatut.findMany).mockResolvedValue([] as never);
  vi.mocked(prisma.trichineAlias.findFirst).mockResolvedValue(null as never);
  vi.mocked(prisma.trichineAlias.create).mockImplementation((async ({ data }: { data: object }) => ({
    id: 'alias-cree',
    ...data,
  })) as never);
});

describe('GET /laboratoire/pool/:reference — fiches du pool', () => {
  test('le LNR ne reçoit ni la fiche SVI → LVD ni ses contacts', async () => {
    connecterLabo('lnr-1', true);
    const ftpSviLvd = ftp('svi-lvd', { destinataire: 'lvd-1', email: 'agent-svi@example.fr' });
    const ftpConfirmation = ftp('confirmation', {
      destinataire: 'lnr-1',
      expediteurEntity: 'lvd-1',
      email: 'agent-lvd@example.fr',
      isLnr: true,
    });
    vi.mocked(prisma.trichinePool.findUnique).mockResolvedValue(
      poolAnalyse([ftpConfirmation, ftpSviLvd]) as never
    );

    const response = await get('/laboratoire/pool/P-26-SVI01-0045');

    expect(response.status).toBe(200);
    expect(response.body.data.pool.TrichinePoolFTPs).toEqual([
      {
        TrichineFTP: {
          numero_fiche: 'F-26-confirmation',
          statut_logistique: TrichineStatutLogistiqueFTP.RECUE,
          DestinataireEntity: { is_lnr: true },
        },
      },
    ]);
    expect(response.body.data.ftp.numero_fiche).toBe('F-26-confirmation');
    expect(JSON.stringify(response.body)).not.toContain('agent-svi@example.fr');
    expect(JSON.stringify(response.body)).not.toContain('F-26-svi-lvd');
  });

  test('le LVD voit sa fiche reçue et la fiche de confirmation qu’il a envoyée au LNR', async () => {
    connecterLabo('lvd-1');
    const ftpSviLvd = ftp('svi-lvd', { destinataire: 'lvd-1', email: 'agent-svi@example.fr' });
    const ftpConfirmation = ftp('confirmation', {
      destinataire: 'lnr-1',
      expediteurEntity: 'lvd-1',
      email: 'agent-lvd@example.fr',
      isLnr: true,
    });
    vi.mocked(prisma.trichinePool.findUnique).mockResolvedValue(
      poolAnalyse([ftpConfirmation, ftpSviLvd]) as never
    );

    const response = await get('/laboratoire/pool/P-26-SVI01-0045');

    expect(response.status).toBe(200);
    expect(response.body.data.ftp.ExpediteurUser.email).toBe('agent-svi@example.fr');
    const fiches = response.body.data.pool.TrichinePoolFTPs.map(
      (lien: { TrichineFTP: { numero_fiche: string } }) => lien.TrichineFTP
    );
    expect(fiches.map((fiche: { numero_fiche: string }) => fiche.numero_fiche)).toEqual([
      'F-26-confirmation',
      'F-26-svi-lvd',
    ]);
    for (const fiche of fiches) {
      expect(Object.keys(fiche).sort()).toEqual(['DestinataireEntity', 'numero_fiche', 'statut_logistique']);
    }
  });

  test('le LVD dont la fiche a été annulée ne voit plus le pool repassé au LVD 2', async () => {
    connecterLabo('lvd-1');
    vi.mocked(prisma.trichinePool.findUnique).mockResolvedValue(
      poolAnalyse([ftpLvd2, ftpAnnuleeLvd1]) as never
    );

    const response = await get('/laboratoire/pool/P-26-SVI01-0045');

    expect(response.status).toBe(404);
    expect(JSON.stringify(response.body)).not.toContain('POSITIF');
  });

  test('le même LVD garde le pool quand la nouvelle fiche lui est adressée', async () => {
    connecterLabo('lvd-1');
    const nouvelleFtp = ftp('nouvelle', { destinataire: 'lvd-1', email: 'svi-nouvelle@example.fr' });
    vi.mocked(prisma.trichinePool.findUnique).mockResolvedValue(
      poolAnalyse([nouvelleFtp, ftpAnnuleeLvd1]) as never
    );

    const response = await get('/laboratoire/pool/P-26-SVI01-0045');

    expect(response.status).toBe(200);
    expect(response.body.data.ftp.numero_fiche).toBe('F-26-nouvelle');
    expect(response.body.data.pool.resultat_analyse).toBe(TrichineResultatAnalyse.POSITIF);
  });
});

describe('Registres laboratoire — fiche annulée', () => {
  test('les listes de pools et d’échantillons ignorent les fiches annulées', async () => {
    connecterLabo('lvd-1');

    await get('/laboratoire/pools');
    await get('/laboratoire/echantillons');

    const filtreAttendu = {
      some: {
        TrichineFTP: expect.objectContaining({
          statut_logistique: {
            notIn: [TrichineStatutLogistiqueFTP.BROUILLON, TrichineStatutLogistiqueFTP.ANNULEE],
          },
          destinataire_entity_id: { in: ['lvd-1'] },
        }),
      },
    };
    expect(vi.mocked(prisma.trichinePool.findMany).mock.calls[0][0]?.where?.TrichinePoolFTPs).toEqual(
      filtreAttendu
    );
    expect(vi.mocked(prisma.trichineEchantillon.findMany).mock.calls[0][0]?.where?.TrichinePool).toEqual(
      expect.objectContaining({ TrichinePoolFTPs: filtreAttendu })
    );
  });
});

describe('GET /laboratoire/ftp — fiche annulée', () => {
  test('le détail garde l’en-tête de la fiche mais pas ce que le LVD 2 a fait des pools', async () => {
    connecterLabo('lvd-1');
    const pool = poolAnalyse([ftpLvd2, ftpAnnuleeLvd1]);
    vi.mocked(prisma.trichineFTP.findUnique).mockResolvedValue({
      ...ftpAnnuleeLvd1,
      FTPParent: null,
      FTPChildren: [],
      Documents: [],
      Aliases: [],
      TrichinePoolFTPs: [{ pool_id: pool.id, TrichinePool: pool }],
    } as never);

    const response = await get('/laboratoire/ftp/F-26-annulee');

    expect(response.status).toBe(200);
    const { ftp: fiche } = response.body.data;
    expect(fiche.numero_fiche).toBe('F-26-annulee');
    expect(fiche.raison_annulation).toBe('Erreur de destinataire');
    const poolRenvoye = fiche.TrichinePoolFTPs[0].TrichinePool;
    expect(poolRenvoye).toMatchObject({
      reference_pool: 'P-26-SVI01-0045',
      statut: TrichineStatutAnalyse.A_COMPLETER,
      date_reception: null,
      date_debut_analyse: null,
      date_fin_analyse: null,
      resultat_analyse: null,
      parasite_identifie: null,
      nombre_larves_lvd: null,
      nombre_larves_lnr: null,
      raison_refus: null,
      commentaire: null,
      Documents: [],
      EchantillonsRetires: [],
    });
    expect(poolRenvoye.Aliases.map((a: { reference: string }) => a.reference)).toEqual([
      'REF-SVI',
      'REF-LVD1',
    ]);
    expect(poolRenvoye.TrichineEchantillons[0]).toMatchObject({
      statut: TrichineStatutAnalyse.A_COMPLETER,
      resultat_analyse: null,
      Documents: [],
      Aliases: [],
    });
    const corps = JSON.stringify(response.body);
    expect(corps).not.toContain('POSITIF');
    expect(corps).not.toContain('LVD 2');
    expect(corps).not.toContain('REF-LVD2');
    expect(corps).not.toContain('doc-lvd-2');
  });

  test('une fiche partie garde ses analyses', async () => {
    connecterLabo('lvd-2');
    const pool = poolAnalyse([ftpLvd2, ftpAnnuleeLvd1]);
    vi.mocked(prisma.trichineFTP.findUnique).mockResolvedValue({
      ...ftpLvd2,
      FTPParent: null,
      FTPChildren: [],
      Documents: [],
      Aliases: [],
      TrichinePoolFTPs: [{ pool_id: pool.id, TrichinePool: pool }],
    } as never);

    const response = await get('/laboratoire/ftp/F-26-lvd2');

    expect(response.status).toBe(200);
    expect(response.body.data.ftp.TrichinePoolFTPs[0].TrichinePool.resultat_analyse).toBe(
      TrichineResultatAnalyse.POSITIF
    );
  });

  test('la liste masque les analyses des pools d’une fiche annulée', async () => {
    connecterLabo('lvd-1');
    const { TrichineEchantillons, EchantillonsRetires, Documents, PoolParent, TrichinePoolFTPs, ...pool } =
      poolAnalyse([]);
    vi.mocked(prisma.trichineFTP.findMany).mockResolvedValue([
      {
        ...ftpAnnuleeLvd1,
        Aliases: [],
        TrichinePoolFTPs: [{ pool_id: pool.id, TrichinePool: { ...pool, TrichineEchantillons: [] } }],
      },
    ] as never);

    const response = await get('/laboratoire/ftp');

    expect(response.status).toBe(200);
    const poolRenvoye = response.body.data.ftps[0].TrichinePoolFTPs[0].TrichinePool;
    expect(poolRenvoye).toMatchObject({
      resultat_analyse: null,
      parasite_identifie: null,
      raison_refus: null,
    });
    expect(JSON.stringify(response.body)).not.toContain('POSITIF');
    expect(JSON.stringify(response.body)).not.toContain('REF-LVD2');
  });
});

describe('PUT /trichine-alias/pool/:id — fiche annulée', () => {
  const putAlias = () =>
    request(app)
      .put('/trichine-alias/pool/pool-1')
      .set('x-test-user', JSON.stringify(laboUser))
      .send({ reference: 'MA-REF' });

  test('le LVD de la fiche annulée ne pose plus de référence sur le pool', async () => {
    connecterLabo('lvd-1');
    vi.mocked(prisma.trichinePool.findUnique).mockResolvedValue({
      ...poolAnalyse([ftpLvd2, ftpAnnuleeLvd1]),
      statut: TrichineStatutAnalyse.EN_COURS_ANALYSES,
    } as never);

    const response = await putAlias();

    expect(response.status).toBe(404);
    expect(prisma.trichineAlias.create).not.toHaveBeenCalled();
  });

  test('le même LVD pose sa référence quand la nouvelle fiche lui est adressée', async () => {
    connecterLabo('lvd-1');
    const nouvelleFtp = ftp('nouvelle', { destinataire: 'lvd-1', email: 'svi-nouvelle@example.fr' });
    vi.mocked(prisma.trichinePool.findUnique).mockResolvedValue({
      ...poolAnalyse([nouvelleFtp, ftpAnnuleeLvd1]),
      statut: TrichineStatutAnalyse.EN_COURS_ANALYSES,
    } as never);

    const response = await putAlias();

    expect(response.status).toBe(200);
  });
});
