import express from 'express';
import request from 'supertest';
import { describe, test, expect, vi } from 'vitest';
import { ApiKeyScope } from '@prisma/client';
import v1Router from '~/controllers/v1/index';

// La liste des fiches d'une entité (GET /v1/fei) exige le scope FEI_READ_FOR_ENTITY.
// Une clé qui n'a plus que FEI_READ_FOR_USER (scope entité retiré par l'admin) est refusée.

vi.mock('~/utils/api', async () => {
  const actual = await vi.importActual<typeof import('~/utils/api')>('~/utils/api');
  return { ...actual, getDedicatedEntityLinkedToApiKey: vi.fn().mockResolvedValue({ id: 'etg-1' }) };
});

vi.mock('passport', () => ({
  default: {
    authenticate: vi.fn(() => (req: any, _res: any, next: any) => {
      req.apiKey = {
        id: 'scope-test-key',
        active: true,
        expires_at: null,
        scopes: String(req.headers['x-test-scopes'] ?? '').split(','),
        dedicated_to_entity_id: 'etg-1',
      };
      next();
    }),
    initialize: vi.fn(() => (_req: any, _res: any, next: any) => next()),
    use: vi.fn(),
  },
}));

const app = express();
app.use(express.json());
app.use('/v1', v1Router);

function getFeis(scopes: Array<ApiKeyScope>) {
  return request(app)
    .get('/v1/fei?date_from=2026-11-01&date_to=2026-11-30')
    .set('Authorization', 'Bearer scope-test-key')
    .set('x-test-scopes', scopes.join(','));
}

describe('GET /v1/fei — scope exigé', () => {
  test('une clé avec seulement FEI_READ_FOR_USER est refusée', async () => {
    const res = await getFeis([ApiKeyScope.FEI_READ_FOR_USER]);
    expect(res.status).toBe(401);
  });

  test('une clé avec FEI_READ_FOR_ENTITY est acceptée', async () => {
    const res = await getFeis([ApiKeyScope.FEI_READ_FOR_ENTITY]);
    expect(res.status).toBe(200);
  });
});
