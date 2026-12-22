import express from 'express';
import request from 'supertest';
import { describe, test, expect, vi, beforeEach } from 'vitest';
import { CarcasseStatus, CarcasseType, FeiOwnerRole } from '@prisma/client';
import prisma from '~/prisma';
import statsRouter from '~/controllers/stats';
import { ALL_DEPARTEMENT_CODES, getViewableFederationEntity } from '~/utils/federation-stats';

// Valorisation du tableau de bord fédération : la requête ne charge que les colonnes utiles et,
// pour une FDC ou une FRC, que les fiches de son périmètre.

vi.mock('passport', () => {
  const authenticate = vi.fn(() => (req: any, _res: any, next: any) => {
    req.user = { id: 'user-frc', roles: ['CHASSEUR'] };
    next();
  });
  return { default: { authenticate }, authenticate };
});

vi.mock('~/utils/federation-stats', async (importOriginal) => {
  const actual = await importOriginal<typeof import('~/utils/federation-stats')>();
  return { ...actual, getViewableFederationEntity: vi.fn() };
});

vi.mock('~/third-parties/sentry', () => ({ capture: vi.fn(), captureException: vi.fn() }));

const app = express();
app.use('/stats', statsRouter);

const carcasse = (overrides: Record<string, unknown>): Record<string, unknown> => ({
  type: CarcasseType.GROS_GIBIER,
  nombre_d_animaux: null,
  svi_carcasse_status: null,
  consommateur_final_usage_domestique: null,
  partage_entre_chasseurs_at: null,
  premier_detenteur_depot_type: null,
  current_owner_role: FeiOwnerRole.PREMIER_DETENTEUR,
  prev_owner_role: FeiOwnerRole.EXAMINATEUR_INITIAL,
  next_owner_role: null,
  CarcasseIntermediaire: [],
  Fei: { commune_mise_a_mort: '03000 Moulins' },
  ...overrides,
});

const lastFindManyArgs = () => vi.mocked(prisma.carcasse.findMany).mock.calls.at(-1)![0] as any;

// les fiches des comptes admin Zacharie (tests, tutos) restent exclues, avec ou sans filtre de périmètre :
// copie de `EXCLUDE_ADMIN_FEI_WHERE` (`controllers/stats.ts`), à garder identique
const excludeAdminFeiWhere = {
  FeiCreatedByUser: { isNot: { isZacharieAdmin: true } },
  FeiExaminateurInitialUser: { isNot: { isZacharieAdmin: true } },
  FeiPremierDetenteurUser: { isNot: { isZacharieAdmin: true } },
};

describe('GET /stats/federation/valorisation', () => {
  beforeEach(() => {
    vi.mocked(getViewableFederationEntity).mockResolvedValue({
      id: 'federation-frc',
      nom_d_usage: 'FRC test',
      scope_departements_codes: ['03', '07'],
    } as any);
    vi.mocked(prisma.carcasse.findMany).mockResolvedValue([
      // Allier : un grand gibier passé par l'ETG et saisi, un autre vendu en circuit court
      carcasse({ current_owner_role: FeiOwnerRole.ETG, svi_carcasse_status: CarcasseStatus.SAISIE_TOTALE }),
      carcasse({ next_owner_role: FeiOwnerRole.COMMERCE_DE_DETAIL }),
      // Allier : sans type, ignorée
      carcasse({ type: null }),
      // Ardèche : un grand gibier gardé pour l'usage domestique, deux lots de petit gibier
      carcasse({
        consommateur_final_usage_domestique: new Date(),
        Fei: { commune_mise_a_mort: '07000 Privas' },
      }),
      carcasse({
        type: CarcasseType.PETIT_GIBIER,
        nombre_d_animaux: 5,
        partage_entre_chasseurs_at: new Date(),
        Fei: { commune_mise_a_mort: '07000 Privas' },
      }),
      carcasse({
        type: CarcasseType.PETIT_GIBIER,
        nombre_d_animaux: 3,
        CarcasseIntermediaire: [{ intermediaire_role: FeiOwnerRole.ETG }],
        svi_carcasse_status: CarcasseStatus.ACCEPTE,
        Fei: { commune_mise_a_mort: '07000 Privas' },
      }),
      // Rhône : hors du périmètre
      carcasse({ current_owner_role: FeiOwnerRole.ETG, Fei: { commune_mise_a_mort: '69000 Lyon' } }),
    ] as any);
  });

  test('les chiffres par département et les totaux', async () => {
    const res = await request(app).get('/stats/federation/valorisation');

    expect(res.status).toBe(200);
    expect(res.body.data.scope).toBe('regional');
    expect(res.body.data.departements).toEqual([
      {
        code: '03',
        nom: 'Allier',
        gg: {
          agree: 1,
          agreeAnimaux: 1,
          nonAgree: 1,
          nonAgreeAnimaux: 1,
          domestique: 0,
          domestiqueAnimaux: 0,
          tauxSaisie: 100,
        },
        pg: {
          agree: 0,
          agreeAnimaux: 0,
          nonAgree: 0,
          nonAgreeAnimaux: 0,
          domestique: 0,
          domestiqueAnimaux: 0,
          tauxSaisie: null,
        },
      },
      {
        code: '07',
        nom: 'Ardèche',
        gg: {
          agree: 0,
          agreeAnimaux: 0,
          nonAgree: 0,
          nonAgreeAnimaux: 0,
          domestique: 1,
          domestiqueAnimaux: 1,
          tauxSaisie: null,
        },
        pg: {
          agree: 1,
          agreeAnimaux: 3,
          nonAgree: 0,
          nonAgreeAnimaux: 0,
          domestique: 1,
          domestiqueAnimaux: 5,
          tauxSaisie: 0,
        },
      },
    ]);
    expect(res.body.data.totals).toEqual({
      ggAgree: 1,
      ggNonAgree: 1,
      ggDomestique: 1,
      ggTotal: 3,
      ggSeized: 1,
      ggSviEligible: 2,
      ggTauxSaisie: 50,
      pgAgree: 1,
      pgAgreeAnimaux: 3,
      pgNonAgree: 0,
      pgNonAgreeAnimaux: 0,
      pgDomestique: 1,
      pgDomestiqueAnimaux: 5,
      pgTotal: 2,
      pgTotalAnimaux: 8,
      pgSeized: 0,
      pgSviEligible: 2,
      pgTauxSaisie: 0,
      nationalGgTauxSaisie25_26: 23.9,
    });
  });

  test('la requête ne charge que les colonnes utiles au calcul', async () => {
    await request(app).get('/stats/federation/valorisation');

    const args = lastFindManyArgs();
    expect(args.include).toBeUndefined();
    expect(args.select).toEqual({
      type: true,
      nombre_d_animaux: true,
      svi_carcasse_status: true,
      consommateur_final_usage_domestique: true,
      partage_entre_chasseurs_at: true,
      premier_detenteur_depot_type: true,
      current_owner_role: true,
      prev_owner_role: true,
      next_owner_role: true,
      CarcasseIntermediaire: { select: { intermediaire_role: true } },
      Fei: { select: { commune_mise_a_mort: true } },
    });
  });

  test('une fédération régionale ne charge que les fiches de ses départements (la Corse par « 20 »), hors fiches des comptes admin', async () => {
    vi.mocked(getViewableFederationEntity).mockResolvedValue({
      id: 'federation-frc-plusieurs-regions',
      scope_departements_codes: ['03', '21', '2A', '2B'],
    } as any);

    await request(app).get('/stats/federation/valorisation');

    expect(lastFindManyArgs().where.Fei).toEqual({
      ...excludeAdminFeiWhere,
      OR: [
        { commune_mise_a_mort: { startsWith: '03' } },
        { commune_mise_a_mort: { startsWith: '21' } },
        { commune_mise_a_mort: { startsWith: '20' } },
      ],
    });
  });

  test('la FNC charge toutes les fiches, sans filtre de commune, hors fiches des comptes admin', async () => {
    vi.mocked(getViewableFederationEntity).mockResolvedValue({
      id: 'federation-fnc',
      scope_departements_codes: [...ALL_DEPARTEMENT_CODES],
    } as any);

    await request(app).get('/stats/federation/valorisation');

    expect(lastFindManyArgs().where.Fei).toEqual(excludeAdminFeiWhere);
  });
});
