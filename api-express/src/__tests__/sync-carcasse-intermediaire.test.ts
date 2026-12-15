import { describe, test, expect, vi, beforeEach } from 'vitest';
import { syncCarcasseIntermediaire } from '~/utils/sync-carcasse-intermediaire';
import prisma from '~/prisma';
import { UserRoles } from '@prisma/client';
import type { User } from '@prisma/client';
import { fakeSyncScope } from './fake-sync-scope';

// Comme sync-carcasse.test.ts : ici on couvre l'identité et le mapping, l'autorisation d'accès à
// la carcasse est testée dans permissions-sync-write.test.ts.
// L'utilisateur travaille pour entity-A.
const scope = fakeSyncScope({ entityIds: ['entity-A'] });

const baseFei = { numero: 'FEI-1', deleted_at: null } as any;

const baseCarcasse = {
  zacharie_carcasse_id: 'ZC-1',
  fei_numero: 'FEI-1',
  numero_bracelet: 'BR-1',
} as any;

const etgUser = {
  id: 'user-etg',
  roles: [UserRoles.ETG],
  activated: true,
  isZacharieAdmin: false,
} as unknown as User;

const baseCi = {
  fei_numero: 'FEI-1',
  zacharie_carcasse_id: 'ZC-1',
  intermediaire_id: 'INT-1',
  intermediaire_entity_id: 'entity-A',
  intermediaire_role: 'ETG',
  intermediaire_user_id: 'user-1',
};

beforeEach(() => {
  vi.clearAllMocks();
});

describe('syncCarcasseIntermediaire — validation', () => {
  test('missing fei_numero → throws', async () => {
    await expect(
      syncCarcasseIntermediaire('', 'INT-1', 'ZC-1', baseCi as any, etgUser, scope)
    ).rejects.toThrow('Le numéro de fiche est obligatoire');
  });

  test('parent FEI not found → throws "Fiche non trouvée"', async () => {
    vi.mocked(prisma.fei.findUnique).mockResolvedValueOnce(null);

    await expect(
      syncCarcasseIntermediaire('FEI-MISSING', 'INT-1', 'ZC-1', baseCi as any, etgUser, scope)
    ).rejects.toThrow('Fiche non trouvée');
  });

  test('missing zacharie_carcasse_id → throws', async () => {
    vi.mocked(prisma.fei.findUnique).mockResolvedValueOnce(baseFei);

    await expect(
      syncCarcasseIntermediaire('FEI-1', 'INT-1', '', baseCi as any, etgUser, scope)
    ).rejects.toThrow('Le numéro de la carcasse est obligatoire');
  });

  test('carcasse not found → throws "Carcasse not found"', async () => {
    vi.mocked(prisma.fei.findUnique).mockResolvedValueOnce(baseFei);
    vi.mocked(prisma.carcasse.findFirst).mockResolvedValueOnce(null);

    await expect(
      syncCarcasseIntermediaire('FEI-1', 'INT-1', 'ZC-1', baseCi as any, etgUser, scope)
    ).rejects.toThrow('Carcasse not found');
  });

  test('missing intermediaire_id → throws', async () => {
    vi.mocked(prisma.fei.findUnique).mockResolvedValueOnce(baseFei);
    vi.mocked(prisma.carcasse.findFirst).mockResolvedValueOnce(baseCarcasse);

    await expect(
      syncCarcasseIntermediaire('FEI-1', '', 'ZC-1', baseCi as any, etgUser, scope)
    ).rejects.toThrow("L'identifiant du destinataire est obligatoire");
  });
});

describe('syncCarcasseIntermediaire — upsert', () => {
  test('upserts using composite key fei_numero + zacharie_carcasse_id + intermediaire_id', async () => {
    vi.mocked(prisma.fei.findUnique).mockResolvedValueOnce(baseFei);
    vi.mocked(prisma.carcasse.findFirst).mockResolvedValueOnce(baseCarcasse);
    vi.mocked(prisma.carcasseIntermediaire.upsert).mockResolvedValueOnce({} as any);

    await syncCarcasseIntermediaire(
      'FEI-1',
      'INT-1',
      'ZC-1',
      {
        ...baseCi,
        commentaire: 'OK',
        intermediaire_poids: 42,
        numero_bon_reception: 'BR-2025-0042',
      } as any,
      etgUser,
      scope
    );

    const upsertCall = vi.mocked(prisma.carcasseIntermediaire.upsert).mock.calls[0][0];
    expect(upsertCall.where).toEqual({
      fei_numero_zacharie_carcasse_id_intermediaire_id: {
        fei_numero: 'FEI-1',
        zacharie_carcasse_id: 'ZC-1',
        intermediaire_id: 'INT-1',
      },
    });
    expect(upsertCall.create).toMatchObject({
      fei_numero: 'FEI-1',
      zacharie_carcasse_id: 'ZC-1',
      intermediaire_id: 'INT-1',
      numero_bracelet: 'BR-1',
      commentaire: 'OK',
      intermediaire_poids: 42,
      numero_bon_reception: 'BR-2025-0042',
      is_synced: true,
    });
    // l'update reprend le create, moins l'identité de l'intermédiaire
    expect(upsertCall.update).toEqual({
      ...upsertCall.create,
      intermediaire_entity_id: undefined,
      intermediaire_role: undefined,
      intermediaire_user_id: undefined,
      version: { increment: 1 },
      version_user_id: expect.any(String),
    });
  });

  test('hasOwnProperty semantics: omitted fields not in payload', async () => {
    vi.mocked(prisma.fei.findUnique).mockResolvedValueOnce(baseFei);
    vi.mocked(prisma.carcasse.findFirst).mockResolvedValueOnce(baseCarcasse);
    vi.mocked(prisma.carcasseIntermediaire.upsert).mockResolvedValueOnce({} as any);

    await syncCarcasseIntermediaire('FEI-1', 'INT-1', 'ZC-1', baseCi as any, etgUser, scope);

    const upsertCall = vi.mocked(prisma.carcasseIntermediaire.upsert).mock.calls[0][0];
    expect(upsertCall.create).not.toHaveProperty('commentaire');
    expect(upsertCall.create).not.toHaveProperty('intermediaire_poids');
    expect(upsertCall.create).not.toHaveProperty('numero_bon_reception');
    expect(upsertCall.create).not.toHaveProperty('refus');
  });

  test('nombre_d_animaux_acceptes coerces undefined-ish to null', async () => {
    vi.mocked(prisma.fei.findUnique).mockResolvedValueOnce(baseFei);
    vi.mocked(prisma.carcasse.findFirst).mockResolvedValueOnce(baseCarcasse);
    vi.mocked(prisma.carcasseIntermediaire.upsert).mockResolvedValueOnce({} as any);

    await syncCarcasseIntermediaire(
      'FEI-1',
      'INT-1',
      'ZC-1',
      {
        ...baseCi,
        nombre_d_animaux_acceptes: undefined,
      } as any,
      etgUser,
      scope
    );

    const upsertCall = vi.mocked(prisma.carcasseIntermediaire.upsert).mock.calls[0][0];
    expect(upsertCall.create.nombre_d_animaux_acceptes).toBeNull();
  });

  test('nombre_d_animaux_acceptes=0 is kept as 0 (not coerced to null)', async () => {
    vi.mocked(prisma.fei.findUnique).mockResolvedValueOnce(baseFei);
    vi.mocked(prisma.carcasse.findFirst).mockResolvedValueOnce(baseCarcasse);
    vi.mocked(prisma.carcasseIntermediaire.upsert).mockResolvedValueOnce({} as any);

    await syncCarcasseIntermediaire(
      'FEI-1',
      'INT-1',
      'ZC-1',
      {
        ...baseCi,
        nombre_d_animaux_acceptes: 0,
      } as any,
      etgUser,
      scope
    );

    const upsertCall = vi.mocked(prisma.carcasseIntermediaire.upsert).mock.calls[0][0];
    expect(upsertCall.create.nombre_d_animaux_acceptes).toBe(0);
  });

  test('uses the existing carcasse numero_bracelet, not anything from body', async () => {
    vi.mocked(prisma.fei.findUnique).mockResolvedValueOnce(baseFei);
    vi.mocked(prisma.carcasse.findFirst).mockResolvedValueOnce({
      ...baseCarcasse,
      numero_bracelet: 'BR-FROM-DB',
    });
    vi.mocked(prisma.carcasseIntermediaire.upsert).mockResolvedValueOnce({} as any);

    await syncCarcasseIntermediaire(
      'FEI-1',
      'INT-1',
      'ZC-1',
      {
        ...baseCi,
        numero_bracelet: 'BR-FROM-BODY-IGNORED',
      } as any,
      etgUser,
      scope
    );

    const upsertCall = vi.mocked(prisma.carcasseIntermediaire.upsert).mock.calls[0][0];
    expect(upsertCall.create.numero_bracelet).toBe('BR-FROM-DB');
  });
});

describe("syncCarcasseIntermediaire — identité de l'intermédiaire", () => {
  test("intermediaire_user_id du body est ignoré au profit de l'utilisateur courant", async () => {
    vi.mocked(prisma.fei.findUnique).mockResolvedValueOnce(baseFei);
    vi.mocked(prisma.carcasse.findFirst).mockResolvedValueOnce(baseCarcasse);
    vi.mocked(prisma.carcasseIntermediaire.upsert).mockResolvedValueOnce({} as any);

    await syncCarcasseIntermediaire(
      'FEI-1',
      'INT-1',
      'ZC-1',
      { ...baseCi, intermediaire_user_id: 'user-victime' } as any,
      etgUser,
      scope
    );

    const upsertCall = vi.mocked(prisma.carcasseIntermediaire.upsert).mock.calls[0][0];
    expect(upsertCall.create.intermediaire_user_id).toBe('user-etg');
  });

  test("une entité dont l'utilisateur n'est pas membre → throws", async () => {
    vi.mocked(prisma.fei.findUnique).mockResolvedValueOnce(baseFei);
    vi.mocked(prisma.carcasse.findFirst).mockResolvedValueOnce(baseCarcasse);

    await expect(
      syncCarcasseIntermediaire(
        'FEI-1',
        'INT-1',
        'ZC-1',
        { ...baseCi, intermediaire_entity_id: 'entity-autrui' } as any,
        etgUser,
        scope
      )
    ).rejects.toThrow('Vous ne pouvez pas agir au nom de cette entité');
    expect(prisma.carcasseIntermediaire.upsert).not.toHaveBeenCalled();
  });

  test('intermediaire_entity_id vide → throws', async () => {
    vi.mocked(prisma.fei.findUnique).mockResolvedValueOnce(baseFei);
    vi.mocked(prisma.carcasse.findFirst).mockResolvedValueOnce(baseCarcasse);

    await expect(
      syncCarcasseIntermediaire(
        'FEI-1',
        'INT-1',
        'ZC-1',
        { ...baseCi, intermediaire_entity_id: '' } as any,
        etgUser,
        scope
      )
    ).rejects.toThrow('Vous ne pouvez pas agir au nom de cette entité');
  });

  // Un ETG enregistre l'étape de transport du collecteur : le rôle porté par l'enregistrement
  // n'est pas celui de l'utilisateur qui l'écrit.
  test("un rôle différent de celui de l'utilisateur est accepté", async () => {
    vi.mocked(prisma.fei.findUnique).mockResolvedValueOnce(baseFei);
    vi.mocked(prisma.carcasse.findFirst).mockResolvedValueOnce(baseCarcasse);
    vi.mocked(prisma.carcasseIntermediaire.upsert).mockResolvedValueOnce({} as any);

    await syncCarcasseIntermediaire(
      'FEI-1',
      'INT-1',
      'ZC-1',
      { ...baseCi, intermediaire_role: 'COLLECTEUR_PRO' } as any,
      etgUser,
      scope
    );

    const upsertCall = vi.mocked(prisma.carcasseIntermediaire.upsert).mock.calls[0][0];
    expect(upsertCall.create.intermediaire_role).toBe('COLLECTEUR_PRO');
  });
});

describe("syncCarcasseIntermediaire — ligne d'une autre entité", () => {
  // Le collecteur (entity-A) a transporté la carcasse jusqu'à l'ETG (entity-etg), qui l'a refusée.
  const ligneEtg = {
    ...baseCi,
    intermediaire_id: 'INT-ETG',
    intermediaire_entity_id: 'entity-etg',
    intermediaire_role: 'ETG',
    intermediaire_user_id: 'user-etg',
    refus: 'odeur anormale',
    version: 1,
  };
  const collecteurUser = { ...etgUser, id: 'user-collecteur', roles: [UserRoles.COLLECTEUR_PRO] } as User;

  test("un collecteur ne peut pas modifier la ligne de l'ETG", async () => {
    vi.mocked(prisma.fei.findUnique).mockResolvedValueOnce(baseFei);
    vi.mocked(prisma.carcasse.findFirst).mockResolvedValueOnce(baseCarcasse);
    vi.mocked(prisma.carcasseIntermediaire.findUnique).mockResolvedValueOnce(ligneEtg as any);

    await expect(
      syncCarcasseIntermediaire(
        'FEI-1',
        'INT-ETG',
        'ZC-1',
        { ...baseCi, intermediaire_id: 'INT-ETG', refus: null, version: 1 } as any,
        collecteurUser,
        scope
      )
    ).rejects.toThrow('Vous ne pouvez pas agir au nom de cette entité');
    expect(prisma.carcasseIntermediaire.upsert).not.toHaveBeenCalled();
  });

  test('un membre de la même entité modifie la ligne', async () => {
    vi.mocked(prisma.fei.findUnique).mockResolvedValueOnce(baseFei);
    vi.mocked(prisma.carcasse.findFirst).mockResolvedValueOnce(baseCarcasse);
    vi.mocked(prisma.carcasseIntermediaire.findUnique).mockResolvedValueOnce({
      ...ligneEtg,
      intermediaire_entity_id: 'entity-A',
    } as any);
    vi.mocked(prisma.carcasseIntermediaire.upsert).mockResolvedValueOnce({} as any);

    await syncCarcasseIntermediaire(
      'FEI-1',
      'INT-ETG',
      'ZC-1',
      { ...baseCi, intermediaire_id: 'INT-ETG', refus: null, version: 1 } as any,
      etgUser,
      scope
    );
    expect(vi.mocked(prisma.carcasseIntermediaire.upsert).mock.calls[0][0].update.refus).toBeNull();
  });
});

describe('syncCarcasseIntermediaire — date de prise en charge', () => {
  const ligne = { ...baseCi, version: 1, prise_en_charge_at: new Date('2026-12-01T08:00:00Z') };

  async function syncPriseEnCharge(existing: object | null, prise_en_charge_at: unknown) {
    vi.mocked(prisma.fei.findUnique).mockResolvedValueOnce(baseFei);
    vi.mocked(prisma.carcasse.findFirst).mockResolvedValueOnce(baseCarcasse);
    vi.mocked(prisma.carcasseIntermediaire.findUnique).mockResolvedValueOnce(existing as any);
    vi.mocked(prisma.carcasseIntermediaire.upsert).mockResolvedValueOnce({} as any);
    await syncCarcasseIntermediaire(
      'FEI-1',
      'INT-1',
      'ZC-1',
      { ...baseCi, version: 1, prise_en_charge_at } as any,
      etgUser,
      scope
    );
    return vi.mocked(prisma.carcasseIntermediaire.upsert).mock.calls[0][0];
  }

  test("une date de prise en charge enregistrée n'est pas effacée par une date vide", async () => {
    const upsert = await syncPriseEnCharge(ligne, null);
    expect(upsert.update).not.toHaveProperty('prise_en_charge_at');
  });

  test('une date de prise en charge enregistrée peut être corrigée', async () => {
    const corrigee = new Date('2026-12-02T09:00:00Z');
    const upsert = await syncPriseEnCharge(ligne, corrigee);
    expect(upsert.update.prise_en_charge_at).toBe(corrigee);
  });

  test('une ligne créée sans date de prise en charge reste possible', async () => {
    const upsert = await syncPriseEnCharge(null, null);
    expect(upsert.create.prise_en_charge_at).toBeNull();
  });
});
