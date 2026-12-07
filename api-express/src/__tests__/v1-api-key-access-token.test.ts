import express from 'express';
import request from 'supertest';
import { describe, test, expect, vi, beforeEach } from 'vitest';
import v1Router from '~/controllers/v1/index';
import prisma from '~/prisma';

// Lien d'accès à la clé privée d'une clé API : il expire, et une seule requête peut le consommer.

const app = express();
app.use(express.json());
app.use('/v1', v1Router);

const apiKey = {
  id: 'key-1',
  private_key: 'cle-privee',
  slug_for_context: 'partenaire',
  access_token: 'token-1',
  access_token_read_at: null as Date | null,
  access_token_expires_at: new Date(Date.now() + 60_000),
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(prisma.apiKey.findUnique).mockResolvedValue(apiKey as any);
});

describe('GET /v1/api-key/access-token/:access_token', () => {
  test('le lien non consommé renvoie la clé privée', async () => {
    vi.mocked(prisma.apiKey.updateMany).mockResolvedValueOnce({ count: 1 });

    const res = await request(app).get('/v1/api-key/access-token/token-1');

    expect(res.status).toBe(200);
    expect(res.body.data.api_key).toBe('cle-privee');
    const where = vi.mocked(prisma.apiKey.updateMany).mock.calls[0][0]!.where as any;
    expect(where.access_token_read_at).toBeNull();
    expect(where.access_token_expires_at.gt).toBeInstanceOf(Date);
  });

  test('le lien déjà consommé (ou expiré) ne renvoie pas la clé privée', async () => {
    vi.mocked(prisma.apiKey.updateMany).mockResolvedValueOnce({ count: 0 });

    const res = await request(app).get('/v1/api-key/access-token/token-1');

    expect(res.status).toBe(400);
    expect(res.body.data).toBeNull();
  });

  test('un lien inconnu renvoie 404', async () => {
    vi.mocked(prisma.apiKey.findUnique).mockResolvedValueOnce(null);

    const res = await request(app).get('/v1/api-key/access-token/inconnu');

    expect(res.status).toBe(404);
    expect(prisma.apiKey.updateMany).not.toHaveBeenCalled();
  });
});
