import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('~/config', () => ({ ALBERT_API_KEY: 'test-key' }));
vi.mock('~/third-parties/albert', () => ({ albertChatCompletion: vi.fn() }));
vi.mock('~/third-parties/sentry', () => ({ capture: vi.fn() }));

import { albertChatCompletion } from '~/third-parties/albert';
import { capture } from '~/third-parties/sentry';
import {
  findSameDestinataire,
  parseMatch,
  type DestinataireSaisi,
} from '~/utils/match-destinataire-existant';

const saisie: DestinataireSaisi = {
  raison_sociale: 'BOUCHERIE SANZOTTE',
  address_ligne_1: '12 rue Haute',
  code_postal: '76000',
  ville: 'Rouen',
  siret: null,
  qualite_du_destinataire: 'Boucherie',
};

const candidats = [
  {
    id: 'sanzot-centre',
    raison_sociale: 'BOUCHERIE SANZOT',
    address_ligne_1: '1 place du Marché',
    code_postal: '76000',
    ville: 'Rouen',
    siret: null,
  },
  {
    id: 'sanzot-haute',
    raison_sociale: 'BOUCHERIE SANZOT',
    address_ligne_1: '12 rue Haute',
    code_postal: '76000',
    ville: 'Rouen',
    siret: null,
  },
] as any;

function albertRepond(content: string) {
  vi.mocked(albertChatCompletion).mockResolvedValueOnce({
    message: { role: 'assistant', content },
    finishReason: 'stop',
  });
}

describe('parseMatch', () => {
  test.each([
    ['1', 0],
    [' 2\n', 1],
    ['`2`.', 1],
  ])('%j → index %s', (content, expected) => {
    expect(parseMatch(content, 2)).toBe(expected);
  });

  test.each([['AUCUN'], ['0'], ['3'], ['Le numéro 2'], [''], [null]])('%j → aucun', (content) => {
    expect(parseMatch(content, 2)).toBeNull();
  });
});

describe('findSameDestinataire', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  test('envoie la saisie et les établissements numérotés, renvoie celui que désigne Albert', async () => {
    albertRepond('2');

    const match = await findSameDestinataire(saisie, candidats);

    expect(match?.id).toBe('sanzot-haute');
    const userMessage = vi.mocked(albertChatCompletion).mock.calls[0][0].messages[1].content as string;
    expect(userMessage).toContain('BOUCHERIE SANZOTTE');
    expect(userMessage).toContain(
      '1. Raison sociale : BOUCHERIE SANZOT | Adresse : 1 place du Marché, 76000 Rouen'
    );
    expect(userMessage).toContain(
      '2. Raison sociale : BOUCHERIE SANZOT | Adresse : 12 rue Haute, 76000 Rouen'
    );
  });

  test('AUCUN → null', async () => {
    albertRepond('AUCUN');
    expect(await findSameDestinataire(saisie, candidats)).toBeNull();
  });

  test('aucun établissement à comparer → null, sans appeler Albert', async () => {
    expect(await findSameDestinataire(saisie, [])).toBeNull();
    expect(albertChatCompletion).not.toHaveBeenCalled();
  });

  test('Albert en erreur → null, erreur remontée à Sentry', async () => {
    vi.mocked(albertChatCompletion).mockRejectedValueOnce(new Error('503'));
    expect(await findSameDestinataire(saisie, candidats)).toBeNull();
    expect(capture).toHaveBeenCalledTimes(1);
  });

  test('Albert ne répond pas en 10 s → null', async () => {
    vi.useFakeTimers();
    vi.mocked(albertChatCompletion).mockReturnValueOnce(new Promise(() => {}));

    const pending = findSameDestinataire(saisie, candidats);
    await vi.advanceTimersByTimeAsync(10 * 1000);

    expect(await pending).toBeNull();
    expect(capture).toHaveBeenCalledTimes(1);
  });
});
