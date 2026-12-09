import express from 'express';
import request from 'supertest';
import { describe, test, expect, vi, beforeEach } from 'vitest';
import userRouter from '~/controllers/user';
import { sendError } from '~/middlewares/errors';
import prisma from '~/prisma';
import { EntityRelationStatus, EntityRelationType, EntityTypes, UserRoles } from '@prisma/client';

// /user/my-relations et /user/my-ccgs : les entités sont envoyées avec les seuls champs qu'affiche
// l'application (fiche, destinataires), pas la ligne complète (responsable, Brevo, codes internes).

vi.mock('~/third-parties/brevo', () => ({
  createBrevoContact: vi.fn().mockResolvedValue(undefined),
  updateBrevoContact: vi.fn().mockResolvedValue(undefined),
  updateBrevoChasseurDeal: vi.fn().mockResolvedValue(undefined),
  sendEmail: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('~/third-parties/sentry', () => ({
  capture: vi.fn(),
  captureException: vi.fn(),
}));

const app = express();
app.use(express.json());
app.use('/user', userRouter);
app.use(sendError);

const etgUser = {
  id: 'user-etg',
  email: 'etg@example.fr',
  roles: [UserRoles.ETG],
  activated: true,
  isZacharieAdmin: false,
};

const chasseur = { ...etgUser, id: 'user-chasseur', roles: [UserRoles.CHASSEUR] };

const INTERNAL_FIELDS = [
  'nom_prenom_responsable',
  'brevo_id',
  'code_etbt_certificat',
  'inc_certificat',
  'inc_decision',
  'code_trichine',
  'prefecture_svi',
  'scope_departements_codes',
  'for_testing',
  'exclude_from_stats',
  'at_least_one_fei_treated',
  'prefilled',
  'onboarded_at',
];

function expectFicheSelect(select: Record<string, unknown>) {
  expect(select.id).toBe(true);
  expect(select.nom_d_usage).toBe(true);
  for (const field of INTERNAL_FIELDS) {
    expect(select[field]).toBeUndefined();
  }
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(prisma.entity.findMany).mockResolvedValue([]);
  vi.mocked(prisma.entityAndUserRelations.findMany).mockResolvedValue([]);
  vi.mocked((prisma as any).userRelations.findMany).mockResolvedValue([]);
});

describe('GET /user/my-relations', () => {
  test('mes entités, mes destinataires et la liste complète des autres entités : champs de fiche seulement', async () => {
    vi.mocked(prisma.entityAndUserRelations.findMany)
      .mockResolvedValueOnce([
        {
          status: EntityRelationStatus.MEMBER,
          EntityRelatedWithUser: {
            id: 'etg-1',
            type: EntityTypes.ETG,
            nom_d_usage: 'ETG 1',
            etg_linked_to_svi_id: 'svi-1',
          },
        },
      ] as any)
      .mockResolvedValueOnce([]);

    const res = await request(app).get('/user/my-relations').set('x-test-user', JSON.stringify(etgUser));

    expect(res.status).toBe(200);
    const [mesEntites, mesDestinataires] = vi.mocked(prisma.entityAndUserRelations.findMany).mock.calls;
    expectFicheSelect((mesEntites[0] as any).select.EntityRelatedWithUser.select);
    expectFicheSelect((mesDestinataires[0] as any).select.EntityRelatedWithUser.select);
    const [svis, autresEntites] = vi.mocked(prisma.entity.findMany).mock.calls;
    // le SVI de l'ETG est retrouvé grâce à etg_linked_to_svi_id, qui n'est pas renvoyé
    expect((svis[0] as any).where.id.in).toEqual(['svi-1']);
    expectFicheSelect((svis[0] as any).select);
    expectFicheSelect((autresEntites[0] as any).select);
    // la liste des autres entités reste complète (ETG, collecteurs…) : seules les colonnes changent
    expect((autresEntites[0] as any).where.type.notIn).not.toContain(EntityTypes.ETG);
    expect((autresEntites[0] as any).where.type.notIn).not.toContain(EntityTypes.COLLECTEUR_PRO);
    expect(res.body.data.entitiesICanHandleCarcassOnBehalf[0]).toEqual({
      id: 'etg-1',
      type: EntityTypes.ETG,
      nom_d_usage: 'ETG 1',
      relation: EntityRelationType.CAN_HANDLE_CARCASSES_ON_BEHALF_ENTITY,
      relationStatus: EntityRelationStatus.MEMBER,
    });
  });
});

describe('GET /user/my-ccgs', () => {
  test('mes CCG : champs de fiche, et seulement nom et email des autres utilisateurs', async () => {
    const res = await request(app).get('/user/my-ccgs').set('x-test-user', JSON.stringify(chasseur));

    expect(res.status).toBe(200);
    const query = vi.mocked(prisma.entity.findMany).mock.calls[0][0] as any;
    expect(query.include).toBeUndefined();
    expectFicheSelect(query.select);
    expect(query.select.ccg_status).toBe(true);
    expect(query.select.EntityRelationsWithUsers.select.UserRelatedWithEntity.select).toEqual({
      id: true,
      email: true,
      nom_de_famille: true,
      prenom: true,
      activated: true,
    });
  });
});
