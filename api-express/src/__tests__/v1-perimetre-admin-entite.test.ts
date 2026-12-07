import express from 'express';
import request from 'supertest';
import { describe, test, expect, vi, beforeEach } from 'vitest';
import { ApiKeyApprovalStatus, ApiKeyScope, EntityRelationStatus, UserRoles } from '@prisma/client';
import v1Router from '~/controllers/v1/index';
import prisma from '~/prisma';
import { sendWebhook } from '~/utils/api';
import { getCarcasseAccessWhere } from '~/utils/carcasse-access';

// API v1 au nom d'un utilisateur : son approbation n'ouvre les carcasses d'une entité que s'il en est
// ADMIN (comme l'approbation au nom d'une entité). Simple MEMBER : seulement ses propres carcasses.
// Le périmètre de l'application (GET /carcasse, sync) reste ADMIN + MEMBER.

const app = express();
app.use(express.json());
app.use('/v1', v1Router);

const ETG_MEMBRE = 'etg-membre';
const ETG_ADMIN = 'etg-admin';
const userEtg = { id: 'user-etg', deleted_at: null as Date | null, roles: [UserRoles.ETG] };

const fetchMock = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
  fetchMock.mockResolvedValue({ status: 200 });
  vi.stubGlobal('fetch', fetchMock);
  vi.mocked(prisma.apiKeyLog.create).mockResolvedValue({} as any);
  vi.mocked(prisma.user.findUnique).mockResolvedValue(userEtg as any);
  vi.mocked(prisma.apiKeyApprovalByUserOrEntity.findFirst).mockResolvedValue({
    status: ApiKeyApprovalStatus.APPROVED,
  } as any);
  // la base filtre les relations sur le statut demandé
  const relations = [
    { entity_id: ETG_MEMBRE, status: EntityRelationStatus.MEMBER },
    { entity_id: ETG_ADMIN, status: EntityRelationStatus.ADMIN },
  ];
  vi.mocked(prisma.entityAndUserRelations.findMany).mockImplementation((async (args: any) => {
    const status = args.where.status;
    const allowed: Array<string> = typeof status === 'string' ? [status] : status.in;
    return relations.filter((relation) => allowed.includes(relation.status));
  }) as any);
});

function carcasseWhere() {
  return JSON.stringify(vi.mocked(prisma.carcasse.findMany).mock.calls[0][0]!.where);
}

describe('routes /user de l’API v1', () => {
  test('GET /v1/carcasse/user : seulement les entités dont l’utilisateur est ADMIN', async () => {
    const res = await request(app)
      .get('/v1/carcasse/user?date_from=2026-11-01&date_to=2026-11-30&email=etg@example.fr')
      .set('Authorization', 'Bearer test-api-key');

    expect(res.status).toBe(200);
    expect(carcasseWhere()).toContain(ETG_ADMIN);
    expect(carcasseWhere()).not.toContain(ETG_MEMBRE);
  });

  test('GET /v1/fei/user : seulement les entités dont l’utilisateur est ADMIN', async () => {
    const res = await request(app)
      .get('/v1/fei/user?date_from=2026-11-01&date_to=2026-11-30&email=etg@example.fr')
      .set('Authorization', 'Bearer test-api-key');

    expect(res.status).toBe(200);
    expect(carcasseWhere()).toContain(ETG_ADMIN);
    expect(carcasseWhere()).not.toContain(ETG_MEMBRE);
  });

  test("le périmètre de l'application garde les entités dont l'utilisateur est MEMBER", async () => {
    const where = JSON.stringify(await getCarcasseAccessWhere(userEtg as any));

    expect(where).toContain(ETG_ADMIN);
    expect(where).toContain(ETG_MEMBRE);
  });
});

describe('webhooks au nom d’un utilisateur', () => {
  const approval = {
    status: ApiKeyApprovalStatus.APPROVED,
    user_id: userEtg.id,
    ApiKey: {
      id: 'key-1',
      active: true,
      deleted_at: null as Date | null,
      expires_at: null as Date | null,
      scopes: [ApiKeyScope.CARCASSE_READ_FOR_USER, ApiKeyScope.FEI_READ_FOR_USER],
      webhook_url: 'https://partenaire.example.fr/webhook',
      private_key: 'secret',
    },
  };

  // la base ne renvoie la carcasse que si son entité est dans le périmètre demandé
  function carcasseOfEntity(entityId: string) {
    const carcasse = { numero_bracelet: 'BR-A', fei_numero: 'ZACH-1', current_owner_entity_id: entityId };
    vi.mocked(prisma.carcasse.findUnique).mockImplementation((async (args: any) =>
      JSON.stringify(args.where).includes(entityId) ? carcasse : null) as any);
    vi.mocked(prisma.carcasse.findMany).mockImplementation((async (args: any) =>
      JSON.stringify(args.where).includes(entityId) ? [carcasse] : []) as any);
    vi.mocked(prisma.fei.findUnique).mockResolvedValue({ numero: 'ZACH-1' } as any);
  }

  test("n'envoie pas la carcasse d'une entité dont l'utilisateur est seulement MEMBER", async () => {
    carcasseOfEntity(ETG_MEMBRE);
    vi.mocked(prisma.apiKeyApprovalByUserOrEntity.findMany).mockResolvedValue([approval] as any);

    await sendWebhook(userEtg.id, 'CARCASSE_ASSIGNEE_AU_PROCHAIN_DETENTEUR', {
      carcasseZacharieId: 'ZACH-1_BR-A',
    });
    await sendWebhook(userEtg.id, 'FEI_CLOTUREE', { feiNumero: 'ZACH-1' });

    expect(fetchMock).not.toHaveBeenCalled();
  });

  test("envoie la carcasse d'une entité dont l'utilisateur est ADMIN", async () => {
    carcasseOfEntity(ETG_ADMIN);
    vi.mocked(prisma.apiKeyApprovalByUserOrEntity.findMany).mockResolvedValue([approval] as any);

    await sendWebhook(userEtg.id, 'CARCASSE_ASSIGNEE_AU_PROCHAIN_DETENTEUR', {
      carcasseZacharieId: 'ZACH-1_BR-A',
    });

    expect(fetchMock).toHaveBeenCalledOnce();
    const payload = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(payload.carcasses).toHaveLength(1);
  });
});
