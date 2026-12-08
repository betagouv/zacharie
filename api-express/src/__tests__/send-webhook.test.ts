import { describe, test, expect, vi, beforeEach } from 'vitest';
import { ApiKeyApprovalStatus, ApiKeyScope } from '@prisma/client';
import prisma from '~/prisma';
import crypto from 'crypto';
import { sendWebhook, signWebhookBody } from '~/utils/api';

const fetchMock = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
  fetchMock.mockResolvedValue({ status: 200 });
  vi.stubGlobal('fetch', fetchMock);
  vi.mocked(prisma.apiKeyLog.create).mockResolvedValue({} as any);
});

const approval = {
  status: ApiKeyApprovalStatus.APPROVED,
  ApiKey: {
    id: 'key-1',
    active: true,
    deleted_at: null as Date | null,
    expires_at: null as Date | null,
    scopes: [ApiKeyScope.CARCASSE_READ_FOR_USER],
    webhook_url: 'https://partenaire.example.fr/webhook',
    private_key: 'secret',
  },
};

describe('sendWebhook', () => {
  test('does nothing without a user id, instead of matching every entity approval', async () => {
    await sendWebhook(null, 'CARCASSE_ASSIGNEE_AU_SVI', { carcasseZacharieId: 'ZACH-1_BR-A' });

    expect(prisma.apiKeyApprovalByUserOrEntity.findMany).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test('sends the v1 API shape, without the raw user rows', async () => {
    vi.mocked(prisma.apiKeyApprovalByUserOrEntity.findMany).mockResolvedValueOnce([approval] as any);
    vi.mocked(prisma.user.findUnique).mockResolvedValueOnce({
      id: 'exam-1',
      deleted_at: null,
      roles: ['CHASSEUR'],
    } as any);
    vi.mocked(prisma.carcasse.findUnique).mockResolvedValueOnce({
      numero_bracelet: 'BR-A',
      fei_numero: 'ZACH-1',
    } as any);
    vi.mocked(prisma.fei.findUnique).mockResolvedValueOnce({
      numero: 'ZACH-1',
      FeiExaminateurInitialUser: { prenom: 'Jean', nom_de_famille: 'Dupont' },
      FeiPremierDetenteurUser: null,
      FeiPremierDetenteurEntity: { raison_sociale: 'Chasse du Bois' },
    } as any);

    await sendWebhook('exam-1', 'CARCASSE_ASSIGNEE_AU_SVI', { carcasseZacharieId: 'ZACH-1_BR-A' });

    expect(fetchMock).toHaveBeenCalledOnce();
    const payload = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(payload.event).toBe('CARCASSE_ASSIGNEE_AU_SVI');
    expect(payload.fei).toBeNull();
    expect(payload.carcasses).toHaveLength(1);
    expect(payload.carcasses[0]).toMatchObject({
      numero_bracelet: 'BR-A',
      examinateur_name: 'Jean Dupont',
      premier_detenteur_name: 'Chasse du Bois',
    });
    expect(payload.carcasses[0]).not.toHaveProperty('FeiExaminateurInitialUser');
    await vi.waitFor(() => expect(prisma.apiKeyLog.create).toHaveBeenCalledOnce());
  });

  test.each([
    ['inactive', { active: false }],
    ['soft deleted', { deleted_at: new Date() }],
    ['expired', { expires_at: new Date(0) }],
  ])('does not send data for an %s key', async (_label, keyState) => {
    vi.mocked(prisma.apiKeyApprovalByUserOrEntity.findMany).mockResolvedValueOnce([
      { ...approval, ApiKey: { ...approval.ApiKey, ...keyState } },
    ] as any);

    await sendWebhook('exam-1', 'CARCASSE_ASSIGNEE_AU_SVI', { carcasseZacharieId: 'ZACH-1_BR-A' });

    expect(fetchMock).not.toHaveBeenCalled();
    expect(prisma.carcasse.findUnique).not.toHaveBeenCalled();
  });

  test.each([
    ['FEI with no scopes', 'FEI_APPROBATION_MISE_SUR_LE_MARCHE' as const, { feiNumero: 'ZACH-1' }, []],
    [
      'FEI with only carcass scope',
      'FEI_APPROBATION_MISE_SUR_LE_MARCHE' as const,
      { feiNumero: 'ZACH-1' },
      [ApiKeyScope.CARCASSE_READ_FOR_USER],
    ],
    [
      'carcass with no scopes',
      'CARCASSE_ASSIGNEE_AU_SVI' as const,
      { carcasseZacharieId: 'ZACH-1_BR-A' },
      [],
    ],
    [
      'carcass with only FEI scope',
      'CARCASSE_ASSIGNEE_AU_SVI' as const,
      { carcasseZacharieId: 'ZACH-1_BR-A' },
      [ApiKeyScope.FEI_READ_FOR_USER],
    ],
  ])('does not send %s', async (_label, event, identifiers, scopes) => {
    vi.mocked(prisma.apiKeyApprovalByUserOrEntity.findMany).mockResolvedValueOnce([
      { ...approval, ApiKey: { ...approval.ApiKey, scopes } },
    ] as any);

    await sendWebhook('exam-1', event, identifiers);

    expect(fetchMock).not.toHaveBeenCalled();
    expect(prisma.fei.findUnique).not.toHaveBeenCalled();
    expect(prisma.carcasse.findUnique).not.toHaveBeenCalled();
  });

  test('signs the body with the private key, and never sends the key', async () => {
    vi.mocked(prisma.apiKeyApprovalByUserOrEntity.findMany).mockResolvedValueOnce([approval] as any);
    vi.mocked(prisma.user.findUnique).mockResolvedValueOnce({
      id: 'exam-1',
      deleted_at: null,
      roles: ['CHASSEUR'],
    } as any);
    vi.mocked(prisma.carcasse.findUnique).mockResolvedValueOnce({
      numero_bracelet: 'BR-A',
      fei_numero: 'ZACH-1',
    } as any);
    vi.mocked(prisma.fei.findUnique).mockResolvedValueOnce({ numero: 'ZACH-1' } as any);

    await sendWebhook('exam-1', 'CARCASSE_ASSIGNEE_AU_SVI', { carcasseZacharieId: 'ZACH-1_BR-A' });

    expect(fetchMock).toHaveBeenCalledOnce();
    const { body, headers } = fetchMock.mock.calls[0][1];
    expect(JSON.stringify(headers)).not.toContain('secret');
    expect(headers).not.toHaveProperty('Authorization');
    const timestamp = headers['X-Zacharie-Timestamp'];
    const expected = crypto.createHmac('sha256', 'secret').update(`${timestamp}.${body}`).digest('hex');
    expect(headers['X-Zacharie-Signature']).toBe(`sha256=${expected}`);
  });

  test('signWebhookBody depends on the timestamp and the body', () => {
    const signature = signWebhookBody('secret', '{"a":1}', 1000)['X-Zacharie-Signature'];
    expect(signWebhookBody('secret', '{"a":1}', 1001)['X-Zacharie-Signature']).not.toBe(signature);
    expect(signWebhookBody('secret', '{"a":2}', 1000)['X-Zacharie-Signature']).not.toBe(signature);
    expect(signWebhookBody('autre', '{"a":1}', 1000)['X-Zacharie-Signature']).not.toBe(signature);
  });
});
