import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest';
import { syncCarcasse } from '~/utils/sync-carcasse';
import prisma from '~/prisma';

import {
  UserRoles,
  EntityRelationType,
  EntityRelationStatus,
  CarcasseStatus,
  EntityTypes,
  FeiOwnerRole,
} from '@prisma/client';
import { carcasseAcceptableAutomatiquementWhere } from '~/utils/carcasse-prise-en-charge';
import type { User } from '@prisma/client';
import { fakeSyncScope } from './fake-sync-scope';

// Ce fichier couvre le mapping des champs. L'autorisation d'écriture a ses propres tests
// (permissions-sync-write.test.ts), on passe ici un périmètre permissif.
const scope = fakeSyncScope();

const chasseur = {
  id: 'user-chasseur',
  roles: [UserRoles.CHASSEUR],
  activated: true,
  isZacharieAdmin: false,
} as unknown as User;

const sviUser = {
  id: 'user-svi',
  roles: [UserRoles.SVI],
  activated: true,
  isZacharieAdmin: false,
} as unknown as User;

const baseFei = {
  numero: 'FEI-1',
  deleted_at: null,
  examinateur_initial_user_id: 'user-chasseur',
  premier_detenteur_user_id: 'user-chasseur',
} as any;

const baseCarcasse = {
  zacharie_carcasse_id: 'ZC-1',
  fei_numero: 'FEI-1',
  numero_bracelet: 'BR-1',
  examinateur_anomalies_carcasse: ['old-anomaly'],
  examinateur_anomalies_abats: ['old-abat'],
} as any;

// Type des entités des tests, lu par le contrôle des entités désignées et par celui de l'assignation
// au SVI. Une entité absente de la table n'existe pas.
const ENTITY_TYPES: Record<string, EntityTypes> = {
  'entity-svi': EntityTypes.SVI,
  'entity-etg': EntityTypes.ETG,
  'entity-collecteur': EntityTypes.COLLECTEUR_PRO,
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(prisma.entity.findUnique).mockImplementation((async (args: any) => {
    const type = ENTITY_TYPES[args?.where?.id];
    return type ? { type } : null;
  }) as any);
});

afterEach(() => {
  vi.mocked(prisma.entity.findUnique).mockReset();
});

describe('syncCarcasse — validation', () => {
  test('missing fei_numero → throws', async () => {
    await expect(syncCarcasse('', 'ZC-1', {} as any, chasseur, scope)).rejects.toThrow(
      'Le numéro de fiche est obligatoire'
    );
  });

  test('parent FEI not found → throws "Fiche non trouvée"', async () => {
    vi.mocked(prisma.fei.findUnique).mockResolvedValueOnce(null);
    await expect(syncCarcasse('FEI-MISSING', 'ZC-1', {} as any, chasseur, scope)).rejects.toThrow(
      'Fiche non trouvée'
    );
  });

  test('missing zacharie_carcasse_id → throws', async () => {
    vi.mocked(prisma.fei.findUnique).mockResolvedValueOnce(baseFei);
    await expect(syncCarcasse('FEI-1', '', {} as any, chasseur, scope)).rejects.toThrow(
      'Le numéro de la carcasse est obligatoire'
    );
  });
});

describe('syncCarcasse — create', () => {
  test('new carcasse without numero_bracelet → throws "Le numéro de marquage est obligatoire"', async () => {
    vi.mocked(prisma.fei.findUnique).mockResolvedValueOnce(baseFei);
    vi.mocked(prisma.carcasse.findFirst).mockResolvedValueOnce(null);

    await expect(
      syncCarcasse('FEI-1', 'ZC-NEW', { fei_numero: 'FEI-1' } as any, chasseur, scope)
    ).rejects.toThrow('Le numéro de marquage est obligatoire');

    expect(prisma.carcasse.create).not.toHaveBeenCalled();
  });

  test('new carcasse with numero_bracelet → creates with is_synced=true then updates', async () => {
    vi.mocked(prisma.fei.findUnique).mockResolvedValueOnce(baseFei);
    vi.mocked(prisma.carcasse.findFirst).mockResolvedValueOnce(null);
    vi.mocked(prisma.carcasse.create).mockResolvedValueOnce(baseCarcasse);
    vi.mocked(prisma.carcasse.update).mockResolvedValueOnce(baseCarcasse);

    await syncCarcasse(
      'FEI-1',
      'ZC-1',
      { fei_numero: 'FEI-1', numero_bracelet: 'BR-1' } as any,
      chasseur,
      scope
    );

    const createCall = vi.mocked(prisma.carcasse.create).mock.calls[0][0];
    expect(createCall.data).toMatchObject({
      zacharie_carcasse_id: 'ZC-1',
      fei_numero: 'FEI-1',
      numero_bracelet: 'BR-1',
      is_synced: true,
    });
  });

  test("created_by_user_id vient de l'auteur de la requête, jamais du body", async () => {
    vi.mocked(prisma.fei.findUnique).mockResolvedValueOnce(baseFei);
    vi.mocked(prisma.carcasse.findFirst).mockResolvedValueOnce(null);
    vi.mocked(prisma.carcasse.create).mockResolvedValueOnce(baseCarcasse);
    vi.mocked(prisma.carcasse.update).mockResolvedValueOnce(baseCarcasse);

    await syncCarcasse(
      'FEI-1',
      'ZC-1',
      { fei_numero: 'FEI-1', numero_bracelet: 'BR-1', created_by_user_id: 'user-victime' } as any,
      chasseur,
      scope
    );

    const createCall = vi.mocked(prisma.carcasse.create).mock.calls[0][0];
    expect(createCall.data.created_by_user_id).toBe(chasseur.id);
    const updateCall = vi.mocked(prisma.carcasse.update).mock.calls[0][0];
    expect(updateCall.data).not.toHaveProperty('created_by_user_id');
  });
});

describe('syncCarcasse — update', () => {
  test("le numéro d'une carcasse inspectée par le SVI n'est plus réécrit par l'examinateur", async () => {
    vi.mocked(prisma.fei.findUnique).mockResolvedValueOnce(baseFei);
    vi.mocked(prisma.carcasse.findFirst).mockResolvedValueOnce({
      ...baseCarcasse,
      svi_ipm1_signed_at: new Date(),
    });
    vi.mocked(prisma.carcasse.update).mockResolvedValueOnce(baseCarcasse);

    await syncCarcasse(
      'FEI-1',
      'ZC-1',
      { fei_numero: 'FEI-1', numero_bracelet: 'BR-AUTRE' } as any,
      chasseur,
      scope
    );

    const updateCall = vi.mocked(prisma.carcasse.update).mock.calls[0][0];
    expect(updateCall.data).not.toHaveProperty('numero_bracelet');
  });

  test("avant l'inspection SVI, l'examinateur peut corriger le numéro", async () => {
    vi.mocked(prisma.fei.findUnique).mockResolvedValueOnce(baseFei);
    vi.mocked(prisma.carcasse.findFirst).mockResolvedValueOnce(baseCarcasse);
    vi.mocked(prisma.carcasse.update).mockResolvedValueOnce(baseCarcasse);

    await syncCarcasse(
      'FEI-1',
      'ZC-1',
      { fei_numero: 'FEI-1', numero_bracelet: 'BR-AUTRE' } as any,
      chasseur,
      scope
    );

    const updateCall = vi.mocked(prisma.carcasse.update).mock.calls[0][0];
    expect(updateCall.data).toHaveProperty('numero_bracelet', 'BR-AUTRE');
  });

  test('hasOwnProperty semantics: omitted field not in update payload', async () => {
    vi.mocked(prisma.fei.findUnique).mockResolvedValueOnce(baseFei);
    vi.mocked(prisma.carcasse.findFirst).mockResolvedValueOnce(baseCarcasse);
    vi.mocked(prisma.carcasse.update).mockResolvedValueOnce(baseCarcasse);

    await syncCarcasse(
      'FEI-1',
      'ZC-1',
      { fei_numero: 'FEI-1', heure_evisceration: '14:30' } as any,
      chasseur,
      scope
    );

    const updateCall = vi.mocked(prisma.carcasse.update).mock.calls[0][0];
    expect(updateCall.data).toHaveProperty('heure_evisceration', '14:30');
    expect(updateCall.data).not.toHaveProperty('numero_bracelet');
    expect(updateCall.data).not.toHaveProperty('espece');
    expect(updateCall.data).toHaveProperty('is_synced', true);
  });

  test('examinateur_carcasse_sans_anomalie=true clears BOTH anomaly arrays', async () => {
    vi.mocked(prisma.fei.findUnique).mockResolvedValueOnce(baseFei);
    vi.mocked(prisma.carcasse.findFirst).mockResolvedValueOnce(baseCarcasse);
    vi.mocked(prisma.carcasse.update).mockResolvedValueOnce(baseCarcasse);

    await syncCarcasse(
      'FEI-1',
      'ZC-1',
      { fei_numero: 'FEI-1', examinateur_carcasse_sans_anomalie: true } as any,
      chasseur,
      scope
    );

    const updateCall = vi.mocked(prisma.carcasse.update).mock.calls[0][0];
    expect(updateCall.data.examinateur_carcasse_sans_anomalie).toBe(true);
    expect(updateCall.data.examinateur_anomalies_carcasse).toEqual([]);
    expect(updateCall.data.examinateur_anomalies_abats).toEqual([]);
  });

  test('examinateur_carcasse_sans_anomalie=false does NOT clear anomalies', async () => {
    vi.mocked(prisma.fei.findUnique).mockResolvedValueOnce(baseFei);
    vi.mocked(prisma.carcasse.findFirst).mockResolvedValueOnce(baseCarcasse);
    vi.mocked(prisma.carcasse.update).mockResolvedValueOnce(baseCarcasse);

    await syncCarcasse(
      'FEI-1',
      'ZC-1',
      { fei_numero: 'FEI-1', examinateur_carcasse_sans_anomalie: false } as any,
      chasseur,
      scope
    );

    const updateCall = vi.mocked(prisma.carcasse.update).mock.calls[0][0];
    expect(updateCall.data.examinateur_carcasse_sans_anomalie).toBe(false);
    expect(updateCall.data).not.toHaveProperty('examinateur_anomalies_carcasse');
    expect(updateCall.data).not.toHaveProperty('examinateur_anomalies_abats');
  });

  test('anomalies arrays passed in body are filtered to drop falsy values', async () => {
    vi.mocked(prisma.fei.findUnique).mockResolvedValueOnce(baseFei);
    vi.mocked(prisma.carcasse.findFirst).mockResolvedValueOnce(baseCarcasse);
    vi.mocked(prisma.carcasse.update).mockResolvedValueOnce(baseCarcasse);

    await syncCarcasse(
      'FEI-1',
      'ZC-1',
      {
        fei_numero: 'FEI-1',
        examinateur_anomalies_carcasse: ['a1', '', null, 'a2'],
        examinateur_anomalies_abats: [null, undefined],
      } as any,
      chasseur,
      scope
    );

    const updateCall = vi.mocked(prisma.carcasse.update).mock.calls[0][0];
    expect(updateCall.data.examinateur_anomalies_carcasse).toEqual(['a1', 'a2']);
    expect(updateCall.data.examinateur_anomalies_abats).toEqual([]);
  });

  test('nombre_d_animaux is coerced to Number', async () => {
    vi.mocked(prisma.fei.findUnique).mockResolvedValueOnce(baseFei);
    vi.mocked(prisma.carcasse.findFirst).mockResolvedValueOnce(baseCarcasse);
    vi.mocked(prisma.carcasse.update).mockResolvedValueOnce(baseCarcasse);

    await syncCarcasse(
      'FEI-1',
      'ZC-1',
      { fei_numero: 'FEI-1', nombre_d_animaux: '3' } as any,
      chasseur,
      scope
    );

    const updateCall = vi.mocked(prisma.carcasse.update).mock.calls[0][0];
    expect(updateCall.data.nombre_d_animaux).toBe(3);
  });
});

describe('syncCarcasse — deletion', () => {
  test('soft-delete cascades to CarcasseIntermediaire', async () => {
    vi.mocked(prisma.fei.findUnique).mockResolvedValueOnce(baseFei);
    vi.mocked(prisma.carcasse.findFirst).mockResolvedValueOnce(baseCarcasse);
    vi.mocked(prisma.carcasse.update).mockResolvedValueOnce({
      ...baseCarcasse,
      deleted_at: '2026-03-01',
    } as any);

    const result = await syncCarcasse(
      'FEI-1',
      'ZC-1',
      { fei_numero: 'FEI-1', deleted_at: '2026-03-01' } as any,
      chasseur,
      scope
    );

    expect(result.isDeleted).toBe(true);
    expect(prisma.carcasseIntermediaire.updateMany).toHaveBeenCalledWith({
      where: { zacharie_carcasse_id: 'ZC-1' },
      data: { deleted_at: '2026-03-01', version: { increment: 1 }, version_user_id: expect.any(String) },
    });
  });
});

describe('syncCarcasse — SVI-only fields', () => {
  test('SVI fields are NOT applied for a non-SVI user', async () => {
    vi.mocked(prisma.fei.findUnique).mockResolvedValueOnce(baseFei);
    vi.mocked(prisma.carcasse.findFirst).mockResolvedValueOnce(baseCarcasse);
    vi.mocked(prisma.carcasse.update).mockResolvedValueOnce(baseCarcasse);

    await syncCarcasse(
      'FEI-1',
      'ZC-1',
      {
        fei_numero: 'FEI-1',
        svi_carcasse_commentaire: 'should-be-ignored',
        svi_ipm1_decision: 'should-be-ignored',
      } as any,
      chasseur,
      scope
    );

    const updateCall = vi.mocked(prisma.carcasse.update).mock.calls[0][0];
    expect(updateCall.data).not.toHaveProperty('svi_carcasse_commentaire');
    expect(updateCall.data).not.toHaveProperty('svi_ipm1_decision');
  });

  test('SVI fields ARE applied for an SVI user', async () => {
    vi.mocked(prisma.fei.findUnique).mockResolvedValueOnce(baseFei);
    vi.mocked(prisma.carcasse.findFirst).mockResolvedValueOnce(baseCarcasse);
    vi.mocked(prisma.carcasse.update).mockResolvedValueOnce(baseCarcasse);

    await syncCarcasse(
      'FEI-1',
      'ZC-1',
      {
        fei_numero: 'FEI-1',
        svi_carcasse_commentaire: 'inspected',
        svi_ipm1_decision: 'MISE_SUR_LE_MARCHE',
      } as any,
      sviUser,
      scope
    );

    const updateCall = vi.mocked(prisma.carcasse.update).mock.calls[0][0];
    expect(updateCall.data.svi_carcasse_commentaire).toBe('inspected');
    expect(updateCall.data.svi_ipm1_decision).toBe('MISE_SUR_LE_MARCHE');
  });

  test('la clôture SVI est ignorée pour un non-SVI', async () => {
    vi.mocked(prisma.fei.findUnique).mockResolvedValueOnce(baseFei);
    vi.mocked(prisma.carcasse.findFirst).mockResolvedValueOnce(baseCarcasse);
    vi.mocked(prisma.carcasse.update).mockResolvedValueOnce(baseCarcasse);

    await syncCarcasse(
      'FEI-1',
      'ZC-1',
      {
        fei_numero: 'FEI-1',
        svi_user_id: 'user-chasseur',
        svi_closed_at: new Date(),
        svi_closed_by_user_id: 'user-chasseur',
      } as any,
      chasseur,
      scope
    );

    const updateCall = vi.mocked(prisma.carcasse.update).mock.calls[0][0];
    expect(updateCall.data).not.toHaveProperty('svi_user_id');
    expect(updateCall.data).not.toHaveProperty('svi_closed_at');
    expect(updateCall.data).not.toHaveProperty('svi_closed_by_user_id');
  });

  test('la clôture SVI est appliquée pour un SVI', async () => {
    vi.mocked(prisma.fei.findUnique).mockResolvedValueOnce(baseFei);
    vi.mocked(prisma.carcasse.findFirst).mockResolvedValueOnce(baseCarcasse);
    vi.mocked(prisma.carcasse.update).mockResolvedValueOnce(baseCarcasse);

    const closedAt = new Date();
    await syncCarcasse(
      'FEI-1',
      'ZC-1',
      {
        fei_numero: 'FEI-1',
        svi_user_id: 'user-svi',
        svi_closed_at: closedAt,
        svi_closed_by_user_id: 'user-svi',
      } as any,
      sviUser,
      scope
    );

    const updateCall = vi.mocked(prisma.carcasse.update).mock.calls[0][0];
    expect(updateCall.data.svi_user_id).toBe('user-svi');
    expect(updateCall.data.svi_closed_at).toBe(closedAt);
    expect(updateCall.data.svi_closed_by_user_id).toBe('user-svi');
  });

  // Le statut est recalculé par le client à chaque modification quel que soit le rôle : il ne tombe
  // pas dans le périmètre SVI. L'assignation au SVI, elle, n'appartient qu'à l'ETG détenteur en cours.
  test("un chasseur n'assigne pas sa carcasse au SVI, mais le statut reste écrivable par un non-SVI", async () => {
    vi.mocked(prisma.fei.findUnique).mockResolvedValueOnce(baseFei);
    vi.mocked(prisma.carcasse.findFirst).mockResolvedValueOnce(baseCarcasse);
    vi.mocked(prisma.carcasse.update).mockResolvedValueOnce(baseCarcasse);

    const assignedAt = new Date();
    await syncCarcasse(
      'FEI-1',
      'ZC-1',
      {
        fei_numero: 'FEI-1',
        svi_assigned_at: assignedAt,
        svi_entity_id: 'entity-svi',
        svi_carcasse_status: 'REFUS_ETG_COLLECTEUR',
        svi_carcasse_status_set_at: assignedAt,
      } as any,
      chasseur,
      scope
    );

    const updateCall = vi.mocked(prisma.carcasse.update).mock.calls[0][0];
    expect(updateCall.data).not.toHaveProperty('svi_assigned_at');
    expect(updateCall.data).not.toHaveProperty('svi_entity_id');
    expect(updateCall.data.svi_carcasse_status).toBe('REFUS_ETG_COLLECTEUR');
    expect(updateCall.data.svi_carcasse_status_set_at).toBe(assignedAt);
  });

  // Scénario d'attaque : une fiche et une carcasse créées dans le même envoi, assignées à un SVI par
  // le chasseur lui-même, pour être acceptées automatiquement à J+10 sans ETG ni inspection.
  test("un chasseur ne peut pas assigner au SVI une carcasse qu'il vient de créer", async () => {
    vi.mocked(prisma.fei.findUnique).mockResolvedValueOnce(baseFei);
    vi.mocked(prisma.carcasse.findFirst).mockResolvedValueOnce(null);
    vi.mocked(prisma.carcasse.create).mockResolvedValueOnce({
      ...baseCarcasse,
      created_by_user_id: chasseur.id,
    });
    vi.mocked(prisma.carcasse.update).mockResolvedValueOnce(baseCarcasse);

    await syncCarcasse(
      'FEI-1',
      'ZC-1',
      {
        fei_numero: 'FEI-1',
        numero_bracelet: 'BR-1',
        svi_assigned_at: new Date(),
        svi_entity_id: 'entity-svi',
        current_owner_role: FeiOwnerRole.PREMIER_DETENTEUR,
      } as any,
      chasseur,
      scope
    );

    expect(prisma.carcasse.create).toHaveBeenCalled();
    const updateCall = vi.mocked(prisma.carcasse.update).mock.calls[0][0];
    expect(updateCall.data).not.toHaveProperty('svi_assigned_at');
    expect(updateCall.data).not.toHaveProperty('svi_entity_id');
  });
});

describe('syncCarcasse — next_owner_entity_id side effect', () => {
  test('creates CAN_TRANSMIT relation if missing', async () => {
    vi.mocked(prisma.fei.findUnique).mockResolvedValueOnce(baseFei);
    vi.mocked(prisma.carcasse.findFirst).mockResolvedValueOnce(baseCarcasse);
    vi.mocked(prisma.entityAndUserRelations.findFirst).mockResolvedValueOnce(null);
    vi.mocked(prisma.entityAndUserRelations.create).mockResolvedValue({} as any);
    vi.mocked(prisma.carcasse.update).mockResolvedValueOnce(baseCarcasse);

    await syncCarcasse(
      'FEI-1',
      'ZC-1',
      { fei_numero: 'FEI-1', next_owner_entity_id: 'entity-Y' } as any,
      chasseur,
      scope
    );

    expect(prisma.entityAndUserRelations.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        entity_id: 'entity-Y',
        owner_id: chasseur.id,
        relation: EntityRelationType.CAN_TRANSMIT_CARCASSES_TO_ENTITY,
        status: EntityRelationStatus.MEMBER,
      }),
    });
    // la recherche d'une relation existante ne filtre pas sur le statut
    const relationLookup = vi
      .mocked(prisma.entityAndUserRelations.findFirst)
      .mock.calls.find(
        ([args]: any) => args?.where?.relation === EntityRelationType.CAN_TRANSMIT_CARCASSES_TO_ENTITY
      );
    expect(relationLookup?.[0]?.where).not.toHaveProperty('status');
  });

  // Le chasseur renvoie la carcasse telle qu'il l'a reçue, après que l'ETG l'a transmise au SVI.
  test('unchanged next_owner_entity_id → no relation', async () => {
    const carcasseTransmiseAuSvi = { ...baseCarcasse, next_owner_entity_id: 'entity-svi' };
    vi.mocked(prisma.carcasse.update).mockResolvedValueOnce(carcasseTransmiseAuSvi);

    await syncCarcasse(
      'FEI-1',
      'ZC-1',
      { fei_numero: 'FEI-1', next_owner_entity_id: 'entity-svi' } as any,
      chasseur,
      scope,
      { existingFei: baseFei, existingCarcasse: carcasseTransmiseAuSvi }
    );

    expect(prisma.entityAndUserRelations.findFirst).not.toHaveBeenCalled();
    expect(prisma.entityAndUserRelations.create).not.toHaveBeenCalled();
  });

  test('rejected write → no relation', async () => {
    const carcasseTransmiseAuSvi = { ...baseCarcasse, next_owner_entity_id: 'entity-svi' };

    await expect(
      syncCarcasse(
        'FEI-1',
        'ZC-1',
        { fei_numero: 'FEI-1', next_owner_entity_id: 'entity-Y' } as any,
        chasseur,
        fakeSyncScope({ canWriteCarcasse: async () => false }),
        { existingFei: baseFei, existingCarcasse: carcasseTransmiseAuSvi }
      )
    ).rejects.toThrow("Vous n'avez pas accès à cette carcasse");

    expect(prisma.entityAndUserRelations.create).not.toHaveBeenCalled();
  });

  test('parallel carcasses to the same entity → relation created once', async () => {
    vi.mocked(prisma.entityAndUserRelations.findFirst).mockResolvedValue(null);
    vi.mocked(prisma.entityAndUserRelations.create).mockResolvedValue({} as any);
    vi.mocked(prisma.carcasse.update).mockResolvedValue(baseCarcasse);
    const ensuredRelations = new Map<string, Promise<void>>();

    await Promise.all(
      ['ZC-1', 'ZC-2'].map((id) =>
        syncCarcasse(
          'FEI-1',
          id,
          { fei_numero: 'FEI-1', next_owner_entity_id: 'entity-Y' } as any,
          chasseur,
          scope,
          {
            existingFei: baseFei,
            existingCarcasse: { ...baseCarcasse, zacharie_carcasse_id: id },
            ensuredRelations,
          }
        )
      )
    );

    expect(prisma.entityAndUserRelations.create).toHaveBeenCalledTimes(1);
  });
});

describe('syncCarcasse — champs réservés à un rôle', () => {
  const etgUser = {
    id: 'user-etg',
    roles: [UserRoles.ETG],
    activated: true,
    isZacharieAdmin: false,
  } as unknown as User;
  // L'ETG détient la carcasse mais n'est ni examinateur, ni premier détenteur.
  const etgScope = fakeSyncScope({ isFeiOwner: () => false, isPremierDetenteur: () => false });
  const carcasseDuChasseur = {
    ...baseCarcasse,
    created_by_user_id: 'user-chasseur',
    current_owner_role: FeiOwnerRole.ETG,
    current_owner_entity_id: 'entity-etg',
  };

  // Fiche et carcasse passées en opts, comme le fait le /sync en masse.
  async function syncAsEtg(body: object, existing = carcasseDuChasseur) {
    vi.mocked(prisma.carcasse.update).mockResolvedValueOnce(existing);
    await syncCarcasse('FEI-1', 'ZC-1', { fei_numero: 'FEI-1', ...body } as any, etgUser, etgScope, {
      existingFei: baseFei,
      existingCarcasse: existing,
    });
    return vi.mocked(prisma.carcasse.update).mock.calls[0][0].data;
  }

  test("l'examen hors ligne de la carcasse suit la fiche pour un autre que l'examinateur", async () => {
    vi.mocked(prisma.carcasse.update).mockResolvedValueOnce(carcasseDuChasseur);
    await syncCarcasse(
      'FEI-1',
      'ZC-1',
      { fei_numero: 'FEI-1', examinateur_initial_offline: !baseFei.examinateur_initial_offline } as any,
      etgUser,
      fakeSyncScope({ isFeiOwner: () => true }),
      { existingFei: baseFei, existingCarcasse: carcasseDuChasseur }
    );
    const data = vi.mocked(prisma.carcasse.update).mock.calls[0][0].data;
    expect(data.examinateur_initial_offline).toBe(baseFei.examinateur_initial_offline);
  });

  test("un membre de l'asso premier détenteur enregistre qu'il a validé hors ligne", async () => {
    vi.mocked(prisma.carcasse.update).mockResolvedValueOnce(carcasseDuChasseur);
    await syncCarcasse(
      'FEI-1',
      'ZC-1',
      { fei_numero: 'FEI-1', premier_detenteur_offline: true } as any,
      etgUser,
      fakeSyncScope({ isFeiOwner: () => false, isPremierDetenteur: () => true }),
      { existingFei: baseFei, existingCarcasse: carcasseDuChasseur }
    );
    const data = vi.mocked(prisma.carcasse.update).mock.calls[0][0].data;
    expect(data.premier_detenteur_offline).toBe(true);
  });

  test('le premier détenteur enregistre un partage entre chasseurs, emails tirés de la liste nettoyée', async () => {
    vi.mocked(prisma.carcasse.update).mockResolvedValueOnce(carcasseDuChasseur);
    const partageAt = new Date();
    await syncCarcasse(
      'FEI-1',
      'ZC-1',
      {
        fei_numero: 'FEI-1',
        partage_entre_chasseurs_at: partageAt,
        partage_entre_chasseurs_destinataires: [
          { prenom: 'Paul', nom_de_famille: 'Martin', email: ' Ami@Example.fr' },
          { prenom: 'Paul', nom_de_famille: 'Martin', email: 'ami@example.fr' },
          { prenom: 'Sans', nom_de_famille: 'Email', email: 'pas-un-email' },
        ],
        // ignoré : les emails viennent de la liste des chasseurs
        partage_entre_chasseurs_emails: ['intrus@example.fr'],
      } as any,
      etgUser,
      fakeSyncScope({ isFeiOwner: () => false, isPremierDetenteur: () => true }),
      { existingFei: baseFei, existingCarcasse: carcasseDuChasseur }
    );
    const data = vi.mocked(prisma.carcasse.update).mock.calls[0][0].data;
    expect(data.partage_entre_chasseurs_at).toBe(partageAt);
    expect(data.partage_entre_chasseurs_destinataires).toEqual([
      { prenom: 'Paul', nom_de_famille: 'Martin', email: 'ami@example.fr' },
    ]);
    expect(data.partage_entre_chasseurs_emails).toEqual(['ami@example.fr']);
  });

  test('un détenteur aval ne peut pas écrire de partage entre chasseurs', async () => {
    const data = await syncAsEtg({
      partage_entre_chasseurs_at: new Date(),
      partage_entre_chasseurs_destinataires: [
        { prenom: 'Paul', nom_de_famille: 'Martin', email: 'ami@example.fr' },
      ],
    });
    expect(data).not.toHaveProperty('partage_entre_chasseurs_at');
    expect(data).not.toHaveProperty('partage_entre_chasseurs_destinataires');
    expect(data).not.toHaveProperty('partage_entre_chasseurs_emails');
  });

  test("l'examen et l'identité de la carcasse sont ignorés pour un détenteur aval", async () => {
    const data = await syncAsEtg({
      numero_bracelet: 'BR-AUTRE',
      espece: 'Sanglier',
      nombre_d_animaux: 4,
      examinateur_carcasse_sans_anomalie: true,
      examinateur_anomalies_carcasse: ['a1'],
      examinateur_commentaire: 'rien',
      examinateur_signed_at: new Date(),
      examinateur_initial_approbation_mise_sur_le_marche: true,
    });
    for (const field of [
      'numero_bracelet',
      'espece',
      'nombre_d_animaux',
      'examinateur_carcasse_sans_anomalie',
      'examinateur_anomalies_carcasse',
      'examinateur_anomalies_abats',
      'examinateur_commentaire',
      'examinateur_signed_at',
      'examinateur_initial_approbation_mise_sur_le_marche',
    ]) {
      expect(data).not.toHaveProperty(field);
    }
  });

  test("l'auteur d'une carcasse ajoutée en aval en saisit l'identité, pas l'examen", async () => {
    const data = await syncAsEtg(
      { numero_bracelet: 'BR-AUTRE', espece: 'Sanglier', examinateur_anomalies_carcasse: ['a1'] },
      { ...baseCarcasse, created_by_user_id: etgUser.id }
    );
    expect(data.numero_bracelet).toBe('BR-AUTRE');
    expect(data.espece).toBe('Sanglier');
    expect(data).not.toHaveProperty('examinateur_anomalies_carcasse');
  });

  test('un détenteur aval efface stockage et transport du premier détenteur, sans pouvoir les remplir', async () => {
    const data = await syncAsEtg({
      premier_detenteur_depot_type: null,
      premier_detenteur_transport_type: 'PREMIER_DETENTEUR',
      premier_detenteur_prochain_detenteur_id_cache: 'entity-x',
      consommateur_final_usage_domestique: new Date(),
    });
    expect(data).toHaveProperty('premier_detenteur_depot_type', null);
    expect(data).not.toHaveProperty('premier_detenteur_transport_type');
    expect(data).not.toHaveProperty('premier_detenteur_prochain_detenteur_id_cache');
    expect(data).not.toHaveProperty('consommateur_final_usage_domestique');
  });

  test('une carcasse ajoutée en aval reprend les choix du premier détenteur des autres carcasses', async () => {
    const carcasseCreee = { ...baseCarcasse, created_by_user_id: etgUser.id };
    vi.mocked(prisma.carcasse.create).mockResolvedValueOnce(carcasseCreee);
    // d'autres tests de ce fichier laissent des valeurs findFirst non consommées dans la file
    vi.mocked(prisma.carcasse.findFirst).mockReset();
    vi.mocked(prisma.carcasse.findFirst).mockResolvedValueOnce({
      premier_detenteur_depot_type: 'AUCUN',
      premier_detenteur_transport_type: 'PREMIER_DETENTEUR',
      premier_detenteur_prochain_detenteur_id_cache: 'entity-etg',
    } as any);
    vi.mocked(prisma.carcasse.update).mockResolvedValueOnce(carcasseCreee);

    await syncCarcasse(
      'FEI-1',
      'ZC-1',
      {
        fei_numero: 'FEI-1',
        numero_bracelet: 'BR-1',
        premier_detenteur_transport_type: 'CHOIX-FALSIFIE',
        premier_detenteur_prochain_detenteur_id_cache: 'entity-falsifiee',
      } as any,
      etgUser,
      etgScope,
      { existingFei: baseFei, existingCarcasse: null }
    );

    const data = vi.mocked(prisma.carcasse.update).mock.calls[0][0].data;
    expect(data).toMatchObject({
      premier_detenteur_depot_type: 'AUCUN',
      premier_detenteur_transport_type: 'PREMIER_DETENTEUR',
      premier_detenteur_prochain_detenteur_id_cache: 'entity-etg',
    });
  });

  test("une carcasse ajoutée en aval reprend les choix d'une carcasse de la branche de l'intermédiaire", async () => {
    const accessWhere = { premier_detenteur_prochain_detenteur_id_cache: 'entity-etg-2' };
    const carcasseCreee = { ...baseCarcasse, created_by_user_id: etgUser.id };
    vi.mocked(prisma.carcasse.create).mockResolvedValueOnce(carcasseCreee);
    vi.mocked(prisma.carcasse.findFirst).mockReset();
    vi.mocked(prisma.carcasse.findFirst).mockResolvedValueOnce(null);
    vi.mocked(prisma.carcasse.update).mockResolvedValueOnce(carcasseCreee);

    await syncCarcasse(
      'FEI-1',
      'ZC-1',
      { fei_numero: 'FEI-1', numero_bracelet: 'BR-1' } as any,
      etgUser,
      { ...etgScope, carcasseAccessWhere: accessWhere },
      { existingFei: baseFei, existingCarcasse: null }
    );

    const where = vi.mocked(prisma.carcasse.findFirst).mock.calls[0][0]!.where as any;
    expect(where.AND).toContainEqual(accessWhere);
  });

  test("une carcasse créée par l'examinateur ne cherche pas de carcasse soeur", async () => {
    vi.mocked(prisma.carcasse.create).mockResolvedValueOnce(baseCarcasse);
    vi.mocked(prisma.carcasse.findFirst).mockReset();
    vi.mocked(prisma.carcasse.update).mockResolvedValueOnce(baseCarcasse);

    await syncCarcasse(
      'FEI-1',
      'ZC-1',
      { fei_numero: 'FEI-1', numero_bracelet: 'BR-1' } as any,
      etgUser,
      fakeSyncScope({ isFeiOwner: () => true, isPremierDetenteur: () => false }),
      { existingFei: baseFei, existingCarcasse: null }
    );

    expect(prisma.carcasse.findFirst).not.toHaveBeenCalled();
  });

  test("l'auteur d'une action est toujours l'utilisateur courant, pour une de ses entités", async () => {
    const data = await syncAsEtg({
      intermediaire_closed_at: new Date(),
      intermediaire_closed_by_user_id: 'user-autre',
      intermediaire_closed_by_entity_id: 'entity-autre',
      next_owner_sous_traite_by_user_id: 'user-autre',
      next_owner_sous_traite_by_entity_id: 'entity-etg',
    });
    expect(data.intermediaire_closed_by_user_id).toBe(etgUser.id);
    expect(data).not.toHaveProperty('intermediaire_closed_by_entity_id');
    expect(data.next_owner_sous_traite_by_user_id).toBe(etgUser.id);
    expect(data.next_owner_sous_traite_by_entity_id).toBe('entity-etg');
  });

  test('une valeur déjà enregistrée est conservée', async () => {
    const data = await syncAsEtg(
      { intermediaire_closed_by_user_id: 'user-collegue', intermediaire_closed_by_entity_id: 'entity-autre' },
      {
        ...carcasseDuChasseur,
        intermediaire_closed_by_user_id: 'user-collegue',
        intermediaire_closed_by_entity_id: 'entity-autre',
      }
    );
    expect(data.intermediaire_closed_by_user_id).toBe('user-collegue');
    expect(data.intermediaire_closed_by_entity_id).toBe('entity-autre');
  });

  test('un non-SVI ne pose pas de décision SVI', async () => {
    const data = await syncAsEtg({
      svi_carcasse_status: CarcasseStatus.SAISIE_TOTALE,
      svi_carcasse_status_set_at: new Date(),
    });
    expect(data).not.toHaveProperty('svi_carcasse_status');
    expect(data).not.toHaveProperty('svi_carcasse_status_set_at');
  });

  test('un non-SVI ne réécrit pas une décision SVI', async () => {
    const data = await syncAsEtg(
      { svi_carcasse_status: CarcasseStatus.SANS_DECISION },
      { ...carcasseDuChasseur, svi_carcasse_status: CarcasseStatus.SAISIE_TOTALE }
    );
    expect(data).not.toHaveProperty('svi_carcasse_status');
  });

  const carcasseAssigneeIlYA11Jours = {
    ...carcasseDuChasseur,
    svi_carcasse_status: CarcasseStatus.SANS_DECISION,
    svi_assigned_at: new Date(Date.now() - 11 * 24 * 3600 * 1000),
  };

  test("acceptation automatique 10 jours après l'assignation au SVI, pour une carcasse prise en charge par un ETG", async () => {
    vi.mocked(prisma.carcasse.count).mockResolvedValueOnce(1);
    const data = await syncAsEtg(
      { svi_carcasse_status: CarcasseStatus.ACCEPTE },
      carcasseAssigneeIlYA11Jours
    );
    expect(data.svi_carcasse_status).toBe(CarcasseStatus.ACCEPTE);
    expect(vi.mocked(prisma.carcasse.count).mock.calls[0][0]?.where).toMatchObject({
      zacharie_carcasse_id: 'ZC-1',
      ...carcasseAcceptableAutomatiquementWhere,
    });
  });

  test("pas d'acceptation automatique sans prise en charge par un ETG ni entité SVI", async () => {
    vi.mocked(prisma.carcasse.count).mockResolvedValueOnce(0);
    const data = await syncAsEtg(
      { svi_carcasse_status: CarcasseStatus.ACCEPTE },
      carcasseAssigneeIlYA11Jours
    );
    expect(data).not.toHaveProperty('svi_carcasse_status');
  });

  test("l'ETG détenteur en cours assigne la carcasse à une entité SVI", async () => {
    const assigneeLe = new Date();
    const data = await syncAsEtg({ svi_assigned_at: assigneeLe, svi_entity_id: 'entity-svi' });
    expect(data.svi_assigned_at).toBe(assigneeLe);
    expect(data.svi_entity_id).toBe('entity-svi');
  });

  test("l'assignation à une entité qui n'est pas un SVI est ignorée", async () => {
    const data = await syncAsEtg({ svi_assigned_at: new Date(), svi_entity_id: 'entity-collecteur' });
    expect(data).not.toHaveProperty('svi_assigned_at');
    expect(data).not.toHaveProperty('svi_entity_id');
  });

  test("l'ETG qui prend en charge et assigne au SVI dans le même envoi (hors ligne)", async () => {
    const assigneeLe = new Date();
    const data = await syncAsEtg(
      {
        current_owner_role: FeiOwnerRole.ETG,
        current_owner_entity_id: 'entity-etg',
        svi_assigned_at: assigneeLe,
        svi_entity_id: 'entity-svi',
      },
      {
        ...carcasseDuChasseur,
        current_owner_role: FeiOwnerRole.COLLECTEUR_PRO,
        current_owner_entity_id: 'entity-autre-collecteur',
        next_owner_role: FeiOwnerRole.ETG,
        next_owner_entity_id: 'entity-etg',
      }
    );
    expect(data.svi_assigned_at).toBe(assigneeLe);
    expect(data.svi_entity_id).toBe('entity-svi');
  });

  test("un ETG qui n'est pas détenteur en cours n'assigne pas au SVI", async () => {
    const data = await syncAsEtg(
      { svi_assigned_at: new Date(), svi_entity_id: 'entity-svi' },
      {
        ...carcasseDuChasseur,
        current_owner_role: FeiOwnerRole.COLLECTEUR_PRO,
        current_owner_entity_id: 'entity-autre-collecteur',
        next_owner_role: FeiOwnerRole.ETG,
        next_owner_entity_id: 'entity-etg',
      }
    );
    expect(data).not.toHaveProperty('svi_assigned_at');
    expect(data).not.toHaveProperty('svi_entity_id');
  });

  test("un ETG qui détient la carcasse comme transporteur pour un collecteur n'assigne pas au SVI", async () => {
    const data = await syncAsEtg(
      { svi_assigned_at: new Date(), svi_entity_id: 'entity-svi' },
      {
        ...carcasseDuChasseur,
        current_owner_role: FeiOwnerRole.COLLECTEUR_PRO,
        current_owner_entity_id: 'entity-collecteur',
      }
    );
    expect(data).not.toHaveProperty('svi_assigned_at');
    expect(data).not.toHaveProperty('svi_entity_id');
  });

  test("un utilisateur qui n'a pas le rôle ETG n'assigne pas au SVI une carcasse détenue par un ETG", async () => {
    const collecteur = { id: 'user-collecteur', roles: [UserRoles.COLLECTEUR_PRO] } as unknown as User;
    vi.mocked(prisma.carcasse.update).mockResolvedValueOnce(carcasseDuChasseur);
    await syncCarcasse(
      'FEI-1',
      'ZC-1',
      { fei_numero: 'FEI-1', svi_assigned_at: new Date(), svi_entity_id: 'entity-svi' } as any,
      collecteur,
      etgScope,
      { existingFei: baseFei, existingCarcasse: carcasseDuChasseur }
    );
    const data = vi.mocked(prisma.carcasse.update).mock.calls[0][0].data;
    expect(data).not.toHaveProperty('svi_assigned_at');
    expect(data).not.toHaveProperty('svi_entity_id');
  });

  test("un ETG prochain détenteur n'assigne pas au SVI une carcasse encore détenue par un autre ETG", async () => {
    const data = await syncAsEtg(
      { svi_assigned_at: new Date(), svi_entity_id: 'entity-svi' },
      {
        ...carcasseDuChasseur,
        current_owner_role: FeiOwnerRole.ETG,
        current_owner_entity_id: 'entity-autre-etg',
        next_owner_role: FeiOwnerRole.ETG,
        next_owner_entity_id: 'entity-etg',
      }
    );
    expect(data).not.toHaveProperty('svi_assigned_at');
    expect(data).not.toHaveProperty('svi_entity_id');
  });

  test("le SVI complète la date d'assignation d'une carcasse qui lui est assignée sans date", async () => {
    const existing = {
      ...carcasseDuChasseur,
      next_owner_role: FeiOwnerRole.SVI,
      next_owner_entity_id: 'entity-svi',
      svi_entity_id: 'entity-svi',
      svi_assigned_at: null,
    };
    const assigneeLe = new Date();
    vi.mocked(prisma.carcasse.update).mockResolvedValueOnce(existing);
    await syncCarcasse(
      'FEI-1',
      'ZC-1',
      { fei_numero: 'FEI-1', svi_assigned_at: assigneeLe, svi_entity_id: 'entity-svi' } as any,
      sviUser,
      fakeSyncScope({ entityIds: ['entity-svi'], isFeiOwner: () => false, isPremierDetenteur: () => false }),
      { existingFei: baseFei, existingCarcasse: existing }
    );
    const data = vi.mocked(prisma.carcasse.update).mock.calls[0][0].data;
    expect(data.svi_assigned_at).toBe(assigneeLe);
  });

  test("le SVI n'assigne pas la carcasse à une entité qui n'est pas un SVI", async () => {
    const existing = {
      ...carcasseDuChasseur,
      svi_entity_id: 'entity-svi',
      svi_assigned_at: new Date(),
    };
    vi.mocked(prisma.carcasse.update).mockResolvedValueOnce(existing);
    await syncCarcasse(
      'FEI-1',
      'ZC-1',
      { fei_numero: 'FEI-1', svi_entity_id: 'entity-collecteur' } as any,
      sviUser,
      fakeSyncScope({ entityIds: ['entity-svi'], isFeiOwner: () => false, isPremierDetenteur: () => false }),
      { existingFei: baseFei, existingCarcasse: existing }
    );
    const data = vi.mocked(prisma.carcasse.update).mock.calls[0][0].data;
    expect(data).not.toHaveProperty('svi_entity_id');
  });

  test("un collecteur qui ajoute une carcasse manquante recopie l'assignation d'une carcasse sœur", async () => {
    const collecteur = { id: 'user-collecteur', roles: [UserRoles.COLLECTEUR_PRO] } as unknown as User;
    const assigneeLe = new Date(Date.now() - 5 * 24 * 3600 * 1000);
    vi.mocked(prisma.carcasse.create).mockResolvedValueOnce({
      ...baseCarcasse,
      created_by_user_id: collecteur.id,
    });
    vi.mocked(prisma.carcasse.update).mockResolvedValueOnce(baseCarcasse);
    vi.mocked(prisma.carcasse.findFirst)
      .mockResolvedValueOnce(null) // choix du premier détenteur repris d'une carcasse sœur
      .mockResolvedValueOnce({ zacharie_carcasse_id: 'ZC-SOEUR' } as any) // assignation recopiée
      .mockResolvedValueOnce({ zacharie_carcasse_id: 'ZC-SOEUR' } as any); // date d'assignation
    await syncCarcasse(
      'FEI-1',
      'ZC-1',
      {
        fei_numero: 'FEI-1',
        numero_bracelet: 'BR-2',
        svi_assigned_at: assigneeLe,
        svi_entity_id: 'entity-svi',
      } as any,
      collecteur,
      etgScope,
      { existingFei: baseFei, existingCarcasse: null }
    );
    const data = vi.mocked(prisma.carcasse.update).mock.calls[0][0].data;
    expect(data.svi_assigned_at).toBe(assigneeLe);
    expect(data.svi_entity_id).toBe('entity-svi');
    expect(vi.mocked(prisma.carcasse.findFirst).mock.calls[1][0]?.where).toMatchObject({
      fei_numero: 'FEI-1',
      svi_entity_id: 'entity-svi',
      svi_assigned_at: assigneeLe,
    });
  });

  test("une carcasse ajoutée qui ne recopie aucune assignation existante n'est pas assignée au SVI", async () => {
    const collecteur = { id: 'user-collecteur', roles: [UserRoles.COLLECTEUR_PRO] } as unknown as User;
    vi.mocked(prisma.carcasse.create).mockResolvedValueOnce({
      ...baseCarcasse,
      created_by_user_id: collecteur.id,
    });
    vi.mocked(prisma.carcasse.update).mockResolvedValueOnce(baseCarcasse);
    vi.mocked(prisma.carcasse.findFirst).mockResolvedValueOnce(null).mockResolvedValueOnce(null);
    await syncCarcasse(
      'FEI-1',
      'ZC-1',
      {
        fei_numero: 'FEI-1',
        numero_bracelet: 'BR-2',
        svi_assigned_at: new Date(),
        svi_entity_id: 'entity-svi',
      } as any,
      collecteur,
      etgScope,
      { existingFei: baseFei, existingCarcasse: null }
    );
    const data = vi.mocked(prisma.carcasse.update).mock.calls[0][0].data;
    expect(data).not.toHaveProperty('svi_assigned_at');
    expect(data).not.toHaveProperty('svi_entity_id');
  });

  test("une date d'assignation au SVI antidatée par le client est remplacée par celle du serveur", async () => {
    const avant = Date.now();
    const data = await syncAsEtg({ svi_assigned_at: new Date('2020-01-01') });
    expect((data.svi_assigned_at as Date).getTime()).toBeGreaterThanOrEqual(avant);
  });

  test("une date d'assignation récente du client est conservée (même date pour toute la transmission)", async () => {
    const assigneeLe = new Date(Date.now() - 3 * 3600 * 1000);
    const data = await syncAsEtg({ svi_assigned_at: assigneeLe });
    expect(data.svi_assigned_at).toBe(assigneeLe);
  });

  test("la date d'assignation déjà enregistrée sur la carcasse est conservée quand le client la renvoie", async () => {
    const assigneeLe = new Date(Date.now() - 5 * 24 * 3600 * 1000);
    const data = await syncAsEtg(
      { svi_assigned_at: assigneeLe.toISOString() },
      { ...carcasseDuChasseur, svi_assigned_at: assigneeLe }
    );
    expect(data.svi_assigned_at).toBe(assigneeLe.toISOString());
    expect(prisma.carcasse.findFirst).not.toHaveBeenCalled();
  });

  test("une carcasse ajoutée après l'assignation reprend la date d'une autre carcasse de la fiche", async () => {
    const assigneeLe = new Date(Date.now() - 5 * 24 * 3600 * 1000);
    vi.mocked(prisma.carcasse.findFirst).mockResolvedValueOnce({ zacharie_carcasse_id: 'ZC-SOEUR' } as any);
    const data = await syncAsEtg({ svi_assigned_at: assigneeLe });
    expect(data.svi_assigned_at).toBe(assigneeLe);
    expect(vi.mocked(prisma.carcasse.findFirst).mock.calls[0][0]?.where).toMatchObject({
      fei_numero: 'FEI-1',
      svi_assigned_at: assigneeLe,
    });
  });

  test("l'assignation au SVI peut être retirée", async () => {
    const data = await syncAsEtg(
      { svi_assigned_at: null },
      { ...carcasseDuChasseur, svi_assigned_at: new Date() }
    );
    expect(data.svi_assigned_at).toBeNull();
  });

  test("un manque de l'intermédiaire remplace une acceptation automatique", async () => {
    const data = await syncAsEtg(
      { svi_carcasse_status: CarcasseStatus.MANQUANTE_ETG_COLLECTEUR },
      { ...carcasseDuChasseur, svi_carcasse_status: CarcasseStatus.ACCEPTE }
    );
    expect(data.svi_carcasse_status).toBe(CarcasseStatus.MANQUANTE_ETG_COLLECTEUR);
  });

  test("un refus de l'intermédiaire ne remplace pas une acceptation du SVI après inspection", async () => {
    const data = await syncAsEtg(
      { svi_carcasse_status: CarcasseStatus.REFUS_ETG_COLLECTEUR },
      { ...carcasseDuChasseur, svi_carcasse_status: CarcasseStatus.ACCEPTE, svi_ipm1_date: new Date() }
    );
    expect(data).not.toHaveProperty('svi_carcasse_status');
  });
});

describe('syncCarcasse — suppression', () => {
  const deletedAt = new Date().toISOString();

  test("un détenteur aval ne supprime pas une carcasse qu'il n'a pas ajoutée", async () => {
    const existing = {
      ...baseCarcasse,
      created_by_user_id: 'user-chasseur',
    };
    await expect(
      syncCarcasse(
        'FEI-1',
        'ZC-1',
        { fei_numero: 'FEI-1', deleted_at: deletedAt } as any,
        { id: 'user-etg', roles: [UserRoles.ETG] } as unknown as User,
        fakeSyncScope({ isFeiOwner: () => false, isPremierDetenteur: () => false }),
        { existingFei: baseFei, existingCarcasse: existing }
      )
    ).rejects.toThrow('Vous ne pouvez pas supprimer cette carcasse');
    expect(prisma.carcasse.update).not.toHaveBeenCalled();
  });

  test("l'examinateur ne supprime plus une carcasse prise en charge en aval", async () => {
    const existing = {
      ...baseCarcasse,
      created_by_user_id: chasseur.id,
      current_owner_role: FeiOwnerRole.ETG,
    };
    await expect(
      syncCarcasse('FEI-1', 'ZC-1', { fei_numero: 'FEI-1', deleted_at: deletedAt } as any, chasseur, scope, {
        existingFei: baseFei,
        existingCarcasse: existing,
      })
    ).rejects.toThrow('Vous ne pouvez pas supprimer cette carcasse');
  });

  test("l'examinateur supprime une carcasse tant qu'elle n'est pas prise en charge", async () => {
    const existing = {
      ...baseCarcasse,
      current_owner_role: FeiOwnerRole.PREMIER_DETENTEUR,
    };
    vi.mocked(prisma.carcasse.update).mockResolvedValueOnce(baseCarcasse);
    const result = await syncCarcasse(
      'FEI-1',
      'ZC-1',
      { fei_numero: 'FEI-1', deleted_at: deletedAt } as any,
      chasseur,
      scope,
      { existingFei: baseFei, existingCarcasse: existing }
    );
    expect(result.isDeleted).toBe(true);
  });

  const etgUser = { id: 'user-etg', roles: [UserRoles.ETG] } as unknown as User;
  const etgScope = fakeSyncScope({ isFeiOwner: () => false, isPremierDetenteur: () => false });
  const carcasseAjoutee = {
    ...baseCarcasse,
    created_by_user_id: etgUser.id,
    current_owner_role: FeiOwnerRole.ETG,
  };
  const supprimerEnTantQueEtg = (existing: typeof carcasseAjoutee) =>
    syncCarcasse('FEI-1', 'ZC-1', { fei_numero: 'FEI-1', deleted_at: deletedAt } as any, etgUser, etgScope, {
      existingFei: baseFei,
      existingCarcasse: existing,
    });

  test("l'auteur d'une carcasse ajoutée en aval la supprime (annulation de sa demande)", async () => {
    vi.mocked(prisma.carcasseModificationRequest.count).mockResolvedValueOnce(1);
    vi.mocked(prisma.carcasse.update).mockResolvedValueOnce(baseCarcasse);
    const result = await supprimerEnTantQueEtg(carcasseAjoutee);
    expect(result.isDeleted).toBe(true);
  });

  test("l'auteur d'une carcasse ajoutée en aval ne la supprime pas sans demande en attente", async () => {
    vi.mocked(prisma.carcasseModificationRequest.count).mockResolvedValueOnce(0);
    await expect(supprimerEnTantQueEtg(carcasseAjoutee)).rejects.toThrow(
      'Vous ne pouvez pas supprimer cette carcasse'
    );
    expect(prisma.carcasse.update).not.toHaveBeenCalled();
  });

  test("l'auteur d'une carcasse ajoutée en aval ne la supprime plus après l'inspection SVI", async () => {
    vi.mocked(prisma.carcasseModificationRequest.count).mockResolvedValueOnce(1);
    await expect(
      supprimerEnTantQueEtg({ ...carcasseAjoutee, svi_ipm1_signed_at: new Date() })
    ).rejects.toThrow('Vous ne pouvez pas supprimer cette carcasse');
    expect(prisma.carcasse.update).not.toHaveBeenCalled();
  });
});

describe('syncCarcasse — transmission et décision réservées au détenteur en cours', () => {
  const examinateur = {
    id: 'user-chasseur',
    roles: [UserRoles.CHASSEUR],
    activated: true,
  } as unknown as User;
  // L'examinateur est rattaché à la fiche mais n'est membre d'aucune entité aval.
  const examinateurScope = fakeSyncScope({
    entityIds: [],
    isFeiOwner: () => true,
    isPremierDetenteur: () => true,
  });
  const etgUser = { id: 'user-etg', roles: [UserRoles.ETG], activated: true } as unknown as User;
  const etgScope = fakeSyncScope({
    entityIds: ['entity-etg'],
    isFeiOwner: () => false,
    isPremierDetenteur: () => false,
  });

  // L'ETG a pris la carcasse en charge puis l'a refusée.
  const carcasseRefuseeParEtg = {
    ...baseCarcasse,
    current_owner_role: FeiOwnerRole.ETG,
    current_owner_entity_id: 'entity-etg',
    current_owner_user_id: 'user-etg',
    prev_owner_role: FeiOwnerRole.PREMIER_DETENTEUR,
    prev_owner_user_id: 'user-chasseur',
    intermediaire_carcasse_refus_intermediaire_id: 'INT-ETG',
    intermediaire_carcasse_refus_motif: 'odeur anormale',
    intermediaire_carcasse_manquante: false,
    svi_carcasse_status: CarcasseStatus.REFUS_ETG_COLLECTEUR,
  };
  const annulationDuRefus = {
    intermediaire_carcasse_refus_intermediaire_id: null as string | null,
    intermediaire_carcasse_refus_motif: null as string | null,
    svi_carcasse_status: CarcasseStatus.SANS_DECISION,
    next_owner_role: FeiOwnerRole.ETG,
    next_owner_entity_id: 'entity-etg-2',
  };

  async function sync(body: object, user: User, syncScope: ReturnType<typeof fakeSyncScope>, existing: any) {
    vi.mocked(prisma.carcasse.update).mockResolvedValueOnce(existing);
    await syncCarcasse('FEI-1', 'ZC-1', { fei_numero: 'FEI-1', ...body } as any, user, syncScope, {
      existingFei: baseFei,
      existingCarcasse: existing,
    });
    return vi.mocked(prisma.carcasse.update).mock.calls[0][0].data;
  }

  test("l'examinateur ne peut pas annuler un refus ETG ni rediriger la carcasse", async () => {
    const data = await sync(annulationDuRefus, examinateur, examinateurScope, carcasseRefuseeParEtg);
    expect(data).not.toHaveProperty('intermediaire_carcasse_refus_intermediaire_id');
    expect(data).not.toHaveProperty('intermediaire_carcasse_refus_motif');
    expect(data).not.toHaveProperty('svi_carcasse_status');
    expect(data).not.toHaveProperty('next_owner_entity_id');
    expect(data).not.toHaveProperty('next_owner_role');
    expect(prisma.entityAndUserRelations.create).not.toHaveBeenCalled();
  });

  test("l'ETG qui a refusé lève son refus", async () => {
    vi.mocked(prisma.carcasseIntermediaire.findFirst).mockResolvedValueOnce({
      intermediaire_entity_id: 'entity-etg',
    } as any);
    const data = await sync(annulationDuRefus, etgUser, etgScope, carcasseRefuseeParEtg);
    expect(data.intermediaire_carcasse_refus_intermediaire_id).toBeNull();
    expect(data.svi_carcasse_status).toBe(CarcasseStatus.SANS_DECISION);
    expect(data.next_owner_entity_id).toBe('entity-etg-2');
  });

  test('le détenteur suivant ne lève pas le refus déclaré par une autre entité', async () => {
    vi.mocked(prisma.carcasseIntermediaire.findFirst).mockResolvedValueOnce({
      intermediaire_entity_id: 'entity-collecteur',
    } as any);
    const data = await sync(annulationDuRefus, etgUser, etgScope, {
      ...carcasseRefuseeParEtg,
      intermediaire_carcasse_refus_intermediaire_id: 'INT-COLLECTEUR',
    });
    expect(data).not.toHaveProperty('intermediaire_carcasse_refus_intermediaire_id');
    expect(data).not.toHaveProperty('svi_carcasse_status');
    // la transmission reste à l'ETG détenteur
    expect(data.next_owner_entity_id).toBe('entity-etg-2');
  });

  test("tant que la carcasse est chez les chasseurs, l'examinateur désigne le premier détenteur", async () => {
    const data = await sync(
      { next_owner_role: FeiOwnerRole.PREMIER_DETENTEUR, next_owner_user_id: 'user-pd' },
      examinateur,
      examinateurScope,
      { ...baseCarcasse, current_owner_role: null, next_owner_role: FeiOwnerRole.PREMIER_DETENTEUR }
    );
    expect(data.next_owner_user_id).toBe('user-pd');
  });

  test('le prochain détenteur prend la carcasse en charge', async () => {
    const data = await sync(
      {
        current_owner_role: FeiOwnerRole.ETG,
        current_owner_entity_id: 'entity-etg',
        current_owner_user_id: 'user-etg',
        next_owner_entity_id: null,
        prev_owner_role: FeiOwnerRole.PREMIER_DETENTEUR,
      },
      etgUser,
      etgScope,
      {
        ...baseCarcasse,
        current_owner_role: FeiOwnerRole.PREMIER_DETENTEUR,
        current_owner_user_id: 'user-chasseur',
        next_owner_role: FeiOwnerRole.ETG,
        next_owner_entity_id: 'entity-etg',
      }
    );
    expect(data.current_owner_entity_id).toBe('entity-etg');
    expect(data.next_owner_entity_id).toBeNull();
    expect(data.prev_owner_role).toBe(FeiOwnerRole.PREMIER_DETENTEUR);
  });
});

describe('syncCarcasse — premier détenteur personne physique', () => {
  test('un id arbitraire est remplacé par la valeur de la fiche', async () => {
    vi.mocked(prisma.fei.findUnique).mockResolvedValueOnce(baseFei);
    vi.mocked(prisma.carcasse.findFirst).mockResolvedValueOnce(baseCarcasse);
    vi.mocked(prisma.carcasse.update).mockResolvedValueOnce(baseCarcasse);
    vi.mocked(prisma.userRelations.findFirst).mockResolvedValueOnce(null);

    await syncCarcasse(
      'FEI-1',
      'ZC-1',
      { fei_numero: 'FEI-1', premier_detenteur_user_id: 'ARBIT' } as any,
      chasseur,
      scope
    );

    const updateCall = vi.mocked(prisma.carcasse.update).mock.calls[0][0];
    expect(updateCall.data).toHaveProperty('premier_detenteur_user_id', 'user-chasseur');
  });

  test('la valeur de la fiche est acceptée', async () => {
    vi.mocked(prisma.fei.findUnique).mockResolvedValueOnce({
      ...baseFei,
      premier_detenteur_user_id: 'user-pd',
    });
    vi.mocked(prisma.carcasse.findFirst).mockResolvedValueOnce(baseCarcasse);
    vi.mocked(prisma.carcasse.update).mockResolvedValueOnce(baseCarcasse);

    await syncCarcasse(
      'FEI-1',
      'ZC-1',
      { fei_numero: 'FEI-1', premier_detenteur_user_id: 'user-pd' } as any,
      chasseur,
      scope
    );

    const updateCall = vi.mocked(prisma.carcasse.update).mock.calls[0][0];
    expect(updateCall.data).toHaveProperty('premier_detenteur_user_id', 'user-pd');
    expect(prisma.userRelations.findFirst).not.toHaveBeenCalled();
  });
});

describe('syncCarcasse — commerce de détail en lecture seule', () => {
  const commerceDeDetail = {
    id: 'user-cc',
    roles: [UserRoles.COMMERCE_DE_DETAIL],
    activated: true,
  } as unknown as User;
  // Le commerce de détail est le destinataire de la carcasse : il est dans le périmètre.
  const ccScope = fakeSyncScope({
    entityIds: ['entity-cc'],
    isFeiOwner: () => false,
    isPremierDetenteur: () => false,
  });
  const carcasseLivree = {
    ...baseCarcasse,
    version: 1,
    version_user_id: 'user-chasseur',
    current_owner_role: FeiOwnerRole.PREMIER_DETENTEUR,
    current_owner_user_id: 'user-chasseur',
    next_owner_role: FeiOwnerRole.COMMERCE_DE_DETAIL,
    next_owner_entity_id: 'entity-cc',
  };

  test.each([
    ['le commentaire de l’examinateur', { examinateur_commentaire: 'modifié par le commerce' }],
    ['les anomalies', { examinateur_anomalies_carcasse: ['anomalie inventée'] }],
    [
      'un refus',
      { intermediaire_carcasse_refus_motif: 'refus', intermediaire_carcasse_refus_intermediaire_id: 'X' },
    ],
    ['la transmission', { next_owner_entity_id: 'entity-autre', next_owner_role: FeiOwnerRole.ETG }],
    ['le statut', { svi_carcasse_status: CarcasseStatus.REFUS_ETG_COLLECTEUR }],
    ['une inspection SVI', { svi_ipm1_decision: 'ACCEPTE', svi_carcasse_commentaire: 'x' }],
  ])('refuse de modifier %s, sans rien écrire', async (_label, body) => {
    await expect(
      syncCarcasse(
        'FEI-1',
        'ZC-1',
        { fei_numero: 'FEI-1', version: 1, ...body } as any,
        commerceDeDetail,
        ccScope,
        {
          existingFei: baseFei,
          existingCarcasse: carcasseLivree,
        }
      )
    ).rejects.toThrow('Vous ne pouvez pas modifier cette carcasse');
    expect(prisma.carcasse.update).not.toHaveBeenCalled();
    expect(prisma.entityAndUserRelations.create).not.toHaveBeenCalled();
  });

  test('refuse la création d’une carcasse', async () => {
    await expect(
      syncCarcasse(
        'FEI-1',
        'ZC-NEW',
        { fei_numero: 'FEI-1', numero_bracelet: 'BR-NEW' } as any,
        commerceDeDetail,
        ccScope,
        { existingFei: baseFei, existingCarcasse: null }
      )
    ).rejects.toThrow('Vous ne pouvez pas modifier cette carcasse');
    expect(prisma.carcasse.create).not.toHaveBeenCalled();
  });

  test('refuse la suppression', async () => {
    await expect(
      syncCarcasse(
        'FEI-1',
        'ZC-1',
        { fei_numero: 'FEI-1', version: 1, deleted_at: new Date() } as any,
        commerceDeDetail,
        ccScope,
        { existingFei: baseFei, existingCarcasse: carcasseLivree }
      )
    ).rejects.toThrow('Vous ne pouvez pas modifier cette carcasse');
    expect(prisma.carcasse.update).not.toHaveBeenCalled();
  });

  test('une carcasse hors périmètre reste refusée pour absence d’accès', async () => {
    await expect(
      syncCarcasse(
        'FEI-1',
        'ZC-1',
        { fei_numero: 'FEI-1', examinateur_commentaire: 'x' } as any,
        commerceDeDetail,
        fakeSyncScope({ canWriteCarcasse: async () => false }),
        { existingFei: baseFei, existingCarcasse: carcasseLivree }
      )
    ).rejects.toThrow("Vous n'avez pas accès à cette carcasse");
  });
});
