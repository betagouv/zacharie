import { describe, test, expect, vi, beforeEach } from 'vitest';
import {
  syncCarcasseModifRequest,
  runCarcasseModifRequestSideEffects,
} from '~/utils/sync-carcasse-modification-request';
import prisma from '~/prisma';
import {
  CarcasseModificationRequestStatus,
  CarcasseModificationRequestType,
  UserRoles,
  type CarcasseModificationRequest,
  type User,
} from '@prisma/client';
import { fakeSyncScope } from './fake-sync-scope';
import { SyncRejectedError } from '~/utils/sync-errors';

vi.mock('~/service/notifications', () => ({
  default: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('~/third-parties/sentry', () => ({
  capture: vi.fn(),
}));

import sendNotificationToUser from '~/service/notifications';

const examinateur = {
  id: 'user-examinateur',
  roles: [UserRoles.CHASSEUR],
  activated: true,
  prenom: 'Jean',
  nom_de_famille: 'Dupont',
} as unknown as User;

const requester = {
  id: 'user-requester',
  roles: [UserRoles.ETG],
  activated: true,
  prenom: 'Alice',
  nom_de_famille: 'Martin',
} as unknown as User;

const stranger = {
  id: 'user-stranger',
  roles: [UserRoles.ETG],
  activated: true,
} as unknown as User;

const baseCarcasse = {
  zacharie_carcasse_id: 'ZC-1',
  fei_numero: 'FEI-1',
  numero_bracelet: 'BR-OLD',
  examinateur_initial_user_id: examinateur.id,
  current_owner_entity_id: 'entity-etg',
  next_owner_entity_id: null,
  deleted_at: null,
  espece: 'Cerf élaphe',
  Fei: {
    numero: 'FEI-1',
    date_mise_a_mort: new Date('2026-04-22'),
    commune_mise_a_mort: 'Villette',
    FeiExaminateurInitialUser: examinateur,
  },
} as any;

const renamePending = {
  id: 'mod-1',
  type: CarcasseModificationRequestType.BRACELET_RENAME,
  status: CarcasseModificationRequestStatus.PENDING,
  zacharie_carcasse_id: 'ZC-1',
  fei_numero: 'FEI-1',
  requested_by_user_id: requester.id,
  requested_by_entity_id: 'entity-etg',
  requested_at: new Date('2026-04-22T10:00:00Z'),
  numero_bracelet_before: 'BR-OLD',
  numero_bracelet_after: 'BR-NEW',
  reviewed_by_user_id: null,
  reviewed_at: null,
  rejection_reason: null,
  comment_intermediaire: null,
  deleted_at: null,
  is_synced: true,
  created_at: new Date('2026-04-22T10:00:00Z'),
  updated_at: new Date('2026-04-22T10:00:00Z'),
} as unknown as CarcasseModificationRequest;

// Périmètre permissif : le cloisonnement est testé dans permissions-sync-write.test.ts.
const scope = fakeSyncScope({ entityIds: ['entity-etg'] });

const newPending = {
  ...renamePending,
  id: 'mod-2',
  type: CarcasseModificationRequestType.NEW_CARCASSE,
  numero_bracelet_before: null,
  numero_bracelet_after: null,
} as unknown as CarcasseModificationRequest;

beforeEach(() => {
  vi.clearAllMocks();
});

// ---------------------------------------------------------------------------
// syncCarcasseModifRequest
// ---------------------------------------------------------------------------

describe('syncCarcasseModifRequest — validation', () => {
  test('missing id → throws', async () => {
    await expect(syncCarcasseModifRequest({} as any, examinateur, scope)).rejects.toThrow('id manquant');
  });

  test('missing zacharie_carcasse_id → throws', async () => {
    await expect(syncCarcasseModifRequest({ id: 'mod-x' } as any, examinateur, scope)).rejects.toThrow(
      'zacharie_carcasse_id manquant'
    );
  });
});

describe('syncCarcasseModifRequest — create', () => {
  test('creates a new modif request with is_synced: true', async () => {
    vi.mocked(prisma.carcasseModificationRequest.findUnique).mockResolvedValueOnce(null);
    vi.mocked(prisma.carcasse.findUnique).mockResolvedValueOnce(baseCarcasse);
    vi.mocked(prisma.carcasseModificationRequest.create).mockResolvedValueOnce(renamePending);

    const result = await syncCarcasseModifRequest({ ...renamePending } as any, requester, scope);

    expect(prisma.carcasseModificationRequest.create).toHaveBeenCalledOnce();
    const createArgs = vi.mocked(prisma.carcasseModificationRequest.create).mock.calls[0][0];
    expect(createArgs.data).toMatchObject({ id: 'mod-1', is_synced: true });

    expect(result.isNew).toBe(true);
    expect(result.transitionedTo).toBeNull();
    expect(result.justCancelled).toBe(false);
  });

  test('RENAME créé → la carcasse est renommée tout de suite', async () => {
    vi.mocked(prisma.carcasseModificationRequest.findUnique).mockResolvedValueOnce(null);
    vi.mocked(prisma.carcasse.findUnique).mockResolvedValueOnce(baseCarcasse);
    vi.mocked(prisma.carcasseModificationRequest.create).mockResolvedValueOnce(renamePending);

    await syncCarcasseModifRequest({ ...renamePending } as any, requester, scope);

    const call = vi.mocked(prisma.carcasse.update).mock.calls[0][0] as any;
    expect(call.where).toEqual({ zacharie_carcasse_id: 'ZC-1' });
    expect(call.data.numero_bracelet).toBe('BR-NEW');
  });

  test('NEW_CARCASSE créé → pas de renommage, seulement le bump updated_at', async () => {
    vi.mocked(prisma.carcasseModificationRequest.findUnique).mockResolvedValueOnce(null);
    vi.mocked(prisma.carcasse.findUnique).mockResolvedValueOnce({
      ...baseCarcasse,
      created_by_user_id: requester.id,
    });
    vi.mocked(prisma.carcasseModificationRequest.create).mockResolvedValueOnce(newPending);

    await syncCarcasseModifRequest({ ...newPending } as any, requester, scope);

    const call = vi.mocked(prisma.carcasse.update).mock.calls[0][0] as any;
    expect(call.data.numero_bracelet).toBeUndefined();
    expect(call.data.updated_at).toBeInstanceOf(Date);
  });

  test("NEW_CARCASSE sur une carcasse ajoutée par quelqu'un d'autre → refusé, rien n'est écrit", async () => {
    vi.mocked(prisma.carcasseModificationRequest.findUnique).mockResolvedValueOnce(null);
    vi.mocked(prisma.carcasse.findUnique).mockResolvedValueOnce({
      ...baseCarcasse,
      created_by_user_id: examinateur.id,
    });

    await expect(syncCarcasseModifRequest({ ...newPending } as any, requester, scope)).rejects.toBeInstanceOf(
      SyncRejectedError
    );
    expect(prisma.carcasseModificationRequest.create).not.toHaveBeenCalled();
    expect(prisma.carcasse.update).not.toHaveBeenCalled();
  });

  test('type de demande inconnu → refusé, rien n’est écrit', async () => {
    vi.mocked(prisma.carcasseModificationRequest.findUnique).mockResolvedValueOnce(null);

    await expect(
      syncCarcasseModifRequest({ ...renamePending, type: 'DELETE_CARCASSE' } as any, requester, scope)
    ).rejects.toBeInstanceOf(SyncRejectedError);
    expect(prisma.carcasseModificationRequest.create).not.toHaveBeenCalled();
    expect(prisma.carcasse.update).not.toHaveBeenCalled();
  });

  test('RENAME créé sur une carcasse inspectée par le SVI → refusé, rien n’est écrit', async () => {
    vi.mocked(prisma.carcasseModificationRequest.findUnique).mockResolvedValueOnce(null);
    vi.mocked(prisma.carcasse.findUnique).mockResolvedValueOnce({
      ...baseCarcasse,
      svi_ipm1_signed_at: new Date(),
    });

    await expect(syncCarcasseModifRequest({ ...renamePending } as any, requester, scope)).rejects.toThrow(
      "Le numéro d'une carcasse inspectée par le SVI ne peut plus être corrigé"
    );
    expect(prisma.carcasseModificationRequest.create).not.toHaveBeenCalled();
    expect(prisma.carcasse.update).not.toHaveBeenCalled();
  });

  test('RENAME créé par le prochain détenteur → la carcasse est renommée', async () => {
    vi.mocked(prisma.carcasseModificationRequest.findUnique).mockResolvedValueOnce(null);
    vi.mocked(prisma.carcasse.findUnique).mockResolvedValueOnce({
      ...baseCarcasse,
      current_owner_entity_id: 'entity-collecteur',
      next_owner_entity_id: 'entity-etg',
    });
    vi.mocked(prisma.carcasseModificationRequest.create).mockResolvedValueOnce(renamePending);

    await syncCarcasseModifRequest({ ...renamePending } as any, requester, scope);

    const call = vi.mocked(prisma.carcasse.update).mock.calls[0][0] as any;
    expect(call.data.numero_bracelet).toBe('BR-NEW');
  });

  test('RENAME créé par un ancien détenteur → refusé, rien n’est écrit', async () => {
    vi.mocked(prisma.carcasseModificationRequest.findUnique).mockResolvedValueOnce(null);
    vi.mocked(prisma.carcasse.findUnique).mockResolvedValueOnce({
      ...baseCarcasse,
      current_owner_entity_id: 'entity-etg-suivant',
      next_owner_entity_id: null,
    });

    await expect(syncCarcasseModifRequest({ ...renamePending } as any, requester, scope)).rejects.toThrow(
      'Seul le détenteur actuel de la carcasse peut corriger son numéro'
    );
    expect(prisma.carcasseModificationRequest.create).not.toHaveBeenCalled();
    expect(prisma.carcasse.update).not.toHaveBeenCalled();
  });

  test("seuls les champs connus du body sont enregistrés, le numéro d'origine vient de la carcasse", async () => {
    vi.mocked(prisma.carcasseModificationRequest.findUnique).mockResolvedValueOnce(null);
    vi.mocked(prisma.carcasse.findUnique).mockResolvedValueOnce(baseCarcasse);
    vi.mocked(prisma.carcasseModificationRequest.create).mockResolvedValueOnce(renamePending);

    await syncCarcasseModifRequest(
      {
        ...renamePending,
        numero_bracelet_before: 'BR-FAUX',
        status: CarcasseModificationRequestStatus.APPROVED,
        reviewed_by_user_id: examinateur.id,
      } as any,
      requester,
      scope
    );

    const createArgs = vi.mocked(prisma.carcasseModificationRequest.create).mock.calls[0][0];
    expect(createArgs.data).toMatchObject({
      numero_bracelet_before: 'BR-OLD',
      status: CarcasseModificationRequestStatus.PENDING,
      requested_by_user_id: requester.id,
    });
    expect(createArgs.data).not.toHaveProperty('reviewed_by_user_id');
    expect(createArgs.data.deleted_at).toBeNull();
  });

  test("RENAME par l'auteur de la carcasse → le numéro d'origine vient de la demande", async () => {
    vi.mocked(prisma.carcasseModificationRequest.findUnique).mockResolvedValueOnce(null);
    // la carcasse, synchronisée juste avant dans le même lot, porte déjà le nouveau numéro
    vi.mocked(prisma.carcasse.findUnique).mockResolvedValueOnce({
      ...baseCarcasse,
      numero_bracelet: 'BR-NEW',
      created_by_user_id: requester.id,
    });
    vi.mocked(prisma.carcasseModificationRequest.create).mockResolvedValueOnce(renamePending);

    await syncCarcasseModifRequest({ ...renamePending } as any, requester, scope);

    const createArgs = vi.mocked(prisma.carcasseModificationRequest.create).mock.calls[0][0];
    expect(createArgs.data.numero_bracelet_before).toBe('BR-OLD');
  });

  test('RENAME annulé hors ligne avant sa synchro → créé annulé, la carcasse garde son numéro', async () => {
    const deletedAt = new Date();
    vi.mocked(prisma.carcasseModificationRequest.findUnique).mockResolvedValueOnce(null);
    vi.mocked(prisma.carcasse.findUnique).mockResolvedValueOnce(baseCarcasse);
    vi.mocked(prisma.carcasseModificationRequest.create).mockResolvedValueOnce({
      ...renamePending,
      deleted_at: deletedAt,
    });

    const result = await syncCarcasseModifRequest(
      { ...renamePending, deleted_at: deletedAt } as any,
      requester,
      scope
    );

    const createArgs = vi.mocked(prisma.carcasseModificationRequest.create).mock.calls[0][0];
    expect(createArgs.data.deleted_at).toBe(deletedAt);
    const call = vi.mocked(prisma.carcasse.update).mock.calls[0][0] as any;
    expect(call.data.numero_bracelet).toBeUndefined();

    await runCarcasseModifRequestSideEffects(result, requester);
    expect(sendNotificationToUser).not.toHaveBeenCalled();
  });
});

describe('syncCarcasseModifRequest — approval', () => {
  test('examinateur approving PENDING → transitionedTo APPROVED, row updated', async () => {
    vi.mocked(prisma.carcasseModificationRequest.findUnique).mockResolvedValueOnce(renamePending);
    vi.mocked(prisma.carcasse.findUnique).mockResolvedValueOnce(baseCarcasse);
    vi.mocked(prisma.carcasseModificationRequest.update).mockResolvedValueOnce({
      ...renamePending,
      status: CarcasseModificationRequestStatus.APPROVED,
    } as any);

    const result = await syncCarcasseModifRequest(
      {
        ...renamePending,
        status: CarcasseModificationRequestStatus.APPROVED,
        reviewed_by_user_id: examinateur.id,
        reviewed_at: new Date(),
      } as any,
      examinateur,
      scope
    );

    expect(result.transitionedTo).toBe(CarcasseModificationRequestStatus.APPROVED);
    expect(result.isNew).toBe(false);
    expect(prisma.carcasseModificationRequest.update).toHaveBeenCalledOnce();
  });

  test('non-examinateur approving → throws, row NOT updated', async () => {
    vi.mocked(prisma.carcasseModificationRequest.findUnique).mockResolvedValueOnce(renamePending);
    vi.mocked(prisma.carcasse.findUnique).mockResolvedValueOnce(baseCarcasse);

    await expect(
      syncCarcasseModifRequest(
        {
          ...renamePending,
          status: CarcasseModificationRequestStatus.APPROVED,
          reviewed_by_user_id: stranger.id,
        } as any,
        stranger,
        scope
      )
    ).rejects.toThrow(/examinateur initial/i);

    expect(prisma.carcasseModificationRequest.update).not.toHaveBeenCalled();
  });

  test('carcasse not found during approval check → throws', async () => {
    vi.mocked(prisma.carcasseModificationRequest.findUnique).mockResolvedValueOnce(renamePending);
    vi.mocked(prisma.carcasse.findUnique).mockResolvedValueOnce(null);

    await expect(
      syncCarcasseModifRequest(
        { ...renamePending, status: CarcasseModificationRequestStatus.APPROVED } as any,
        examinateur,
        scope
      )
    ).rejects.toThrow('Carcasse introuvable');
  });
});

describe('syncCarcasseModifRequest — rejection', () => {
  test('examinateur rejecting PENDING → transitionedTo REJECTED', async () => {
    vi.mocked(prisma.carcasseModificationRequest.findUnique).mockResolvedValueOnce(renamePending);
    vi.mocked(prisma.carcasse.findUnique).mockResolvedValueOnce(baseCarcasse);
    vi.mocked(prisma.carcasseModificationRequest.update).mockResolvedValueOnce({
      ...renamePending,
      status: CarcasseModificationRequestStatus.REJECTED,
    } as any);

    const result = await syncCarcasseModifRequest(
      {
        ...renamePending,
        status: CarcasseModificationRequestStatus.REJECTED,
        reviewed_by_user_id: examinateur.id,
        reviewed_at: new Date(),
        rejection_reason: 'pas le bon numéro',
      } as any,
      examinateur,
      scope
    );

    expect(result.transitionedTo).toBe(CarcasseModificationRequestStatus.REJECTED);
    // La décision est signée par le serveur : reviewed_by = l'utilisateur qui refuse.
    const updateArgs = vi.mocked(prisma.carcasseModificationRequest.update).mock.calls[0][0];
    expect(updateArgs.data).toMatchObject({
      status: CarcasseModificationRequestStatus.REJECTED,
      reviewed_by_user_id: examinateur.id,
      rejection_reason: 'pas le bon numéro',
    });
  });

  test('non-examinateur rejecting → throws', async () => {
    vi.mocked(prisma.carcasseModificationRequest.findUnique).mockResolvedValueOnce(renamePending);
    vi.mocked(prisma.carcasse.findUnique).mockResolvedValueOnce(baseCarcasse);

    await expect(
      syncCarcasseModifRequest(
        { ...renamePending, status: CarcasseModificationRequestStatus.REJECTED } as any,
        stranger,
        scope
      )
    ).rejects.toThrow(/examinateur initial/i);
  });
});

describe('syncCarcasseModifRequest — cancellation', () => {
  test('requester cancels their own PENDING → justCancelled: true', async () => {
    vi.mocked(prisma.carcasseModificationRequest.findUnique).mockResolvedValueOnce(renamePending);
    vi.mocked(prisma.carcasseModificationRequest.update).mockResolvedValueOnce({
      ...renamePending,
      deleted_at: new Date(),
    } as any);

    const result = await syncCarcasseModifRequest(
      { ...renamePending, deleted_at: new Date() } as any,
      requester,
      scope
    );

    expect(result.justCancelled).toBe(true);
    expect(result.transitionedTo).toBeNull();
  });

  test('une resynchro ne réécrit ni le commentaire ni les numéros de la demande', async () => {
    vi.mocked(prisma.carcasseModificationRequest.findUnique).mockResolvedValueOnce(renamePending);
    vi.mocked(prisma.carcasseModificationRequest.update).mockResolvedValueOnce(renamePending);

    await syncCarcasseModifRequest(
      { ...renamePending, comment_intermediaire: 'autre', numero_bracelet_after: 'BR-AUTRE' } as any,
      requester,
      scope
    );

    const updateArgs = vi.mocked(prisma.carcasseModificationRequest.update).mock.calls[0][0];
    expect(updateArgs.data).toEqual({ is_synced: true });
  });

  test('non-requester trying to cancel → throws', async () => {
    vi.mocked(prisma.carcasseModificationRequest.findUnique).mockResolvedValueOnce(renamePending);

    await expect(
      syncCarcasseModifRequest({ ...renamePending, deleted_at: new Date() } as any, stranger, scope)
    ).rejects.toThrow(/auteur de la demande/i);

    expect(prisma.carcasseModificationRequest.update).not.toHaveBeenCalled();
  });

  test('cancellation of an already-resolved request → not flagged as justCancelled', async () => {
    vi.mocked(prisma.carcasseModificationRequest.findUnique).mockResolvedValueOnce({
      ...renamePending,
      status: CarcasseModificationRequestStatus.APPROVED,
    } as any);
    vi.mocked(prisma.carcasseModificationRequest.update).mockResolvedValueOnce({} as any);

    const result = await syncCarcasseModifRequest(
      {
        ...renamePending,
        status: CarcasseModificationRequestStatus.APPROVED,
        deleted_at: new Date(),
      } as any,
      requester,
      scope
    );

    expect(result.justCancelled).toBe(false);
  });
});

describe('syncCarcasseModifRequest — idempotence', () => {
  test('re-syncing already-APPROVED row → no transition flagged', async () => {
    vi.mocked(prisma.carcasseModificationRequest.findUnique).mockResolvedValueOnce({
      ...renamePending,
      status: CarcasseModificationRequestStatus.APPROVED,
    } as any);
    vi.mocked(prisma.carcasseModificationRequest.update).mockResolvedValueOnce({} as any);

    const result = await syncCarcasseModifRequest(
      { ...renamePending, status: CarcasseModificationRequestStatus.APPROVED } as any,
      examinateur,
      scope
    );

    expect(result.transitionedTo).toBeNull();
    // No carcasse lookup needed because there's no PENDING→non-PENDING transition.
    expect(prisma.carcasse.findUnique).not.toHaveBeenCalled();
  });

  test('status going from APPROVED back to PENDING (illegal regression) is not a willTransition', async () => {
    vi.mocked(prisma.carcasseModificationRequest.findUnique).mockResolvedValueOnce({
      ...renamePending,
      status: CarcasseModificationRequestStatus.APPROVED,
    } as any);
    vi.mocked(prisma.carcasseModificationRequest.update).mockResolvedValueOnce({} as any);

    const result = await syncCarcasseModifRequest(
      { ...renamePending, status: CarcasseModificationRequestStatus.PENDING } as any,
      examinateur,
      scope
    );

    // willTransition requires existing.status === PENDING; here existing is APPROVED → not a
    // transition, et le statut du client n'est pas réécrit en base.
    expect(result.transitionedTo).toBeNull();
    const updateArgs = vi.mocked(prisma.carcasseModificationRequest.update).mock.calls[0][0];
    expect(updateArgs.data).not.toHaveProperty('status');
  });
});

// ---------------------------------------------------------------------------
// runCarcasseModifRequestSideEffects
// ---------------------------------------------------------------------------

describe('runCarcasseModifRequestSideEffects — create', () => {
  test('isNew → notifies examinateur, no carcasse mutation', async () => {
    vi.mocked(prisma.carcasse.findUnique).mockResolvedValueOnce(baseCarcasse);
    vi.mocked(prisma.entity.findUnique).mockResolvedValueOnce({
      id: 'entity-etg',
      nom_d_usage: 'ETG de la Garenne',
    } as any);

    await runCarcasseModifRequestSideEffects(
      {
        saved: renamePending,
        isNew: true,
        transitionedTo: null,
        justCancelled: false,
      },
      examinateur
    );

    expect(sendNotificationToUser).toHaveBeenCalledOnce();
    expect(prisma.carcasse.update).not.toHaveBeenCalled();
  });
});

describe('runCarcasseModifRequestSideEffects — approval', () => {
  test('RENAME approved → aucune mutation (renommage déjà fait), notifie le demandeur', async () => {
    vi.mocked(prisma.user.findUnique).mockResolvedValueOnce(requester);
    vi.mocked(prisma.carcasse.findUnique).mockResolvedValueOnce(baseCarcasse);

    await runCarcasseModifRequestSideEffects(
      {
        saved: { ...renamePending, status: CarcasseModificationRequestStatus.APPROVED } as any,
        isNew: false,
        transitionedTo: CarcasseModificationRequestStatus.APPROVED,
        justCancelled: false,
      },
      examinateur
    );

    expect(prisma.carcasse.update).not.toHaveBeenCalled();
    expect(sendNotificationToUser).toHaveBeenCalledOnce();
  });

  test('NEW approved with payload → fills examinateur fields + signed_at', async () => {
    vi.mocked(prisma.carcasse.update).mockResolvedValue({} as any);
    vi.mocked(prisma.user.findUnique).mockResolvedValueOnce(requester);
    vi.mocked(prisma.carcasse.findUnique).mockResolvedValueOnce(baseCarcasse);

    await runCarcasseModifRequestSideEffects(
      {
        saved: { ...newPending, status: CarcasseModificationRequestStatus.APPROVED } as any,
        isNew: false,
        transitionedTo: CarcasseModificationRequestStatus.APPROVED,
        justCancelled: false,
      },
      examinateur,
      {
        examinateur_anomalies_carcasse: ['hématome'],
        examinateur_anomalies_abats: [],
        examinateur_commentaire: 'ok',
        examinateur_carcasse_sans_anomalie: false,
        examinateur_approbation_mise_sur_le_marche: true,
      }
    );

    const call = vi.mocked(prisma.carcasse.update).mock.calls[0][0];
    expect(call.data).toMatchObject({
      examinateur_anomalies_carcasse: ['hématome'],
      examinateur_anomalies_abats: [],
      examinateur_commentaire: 'ok',
      examinateur_carcasse_sans_anomalie: false,
    });
    expect(call.data.examinateur_signed_at).toBeInstanceOf(Date);
  });
});

describe('runCarcasseModifRequestSideEffects — rejection', () => {
  test('NEW rejected → soft-deletes carcasse', async () => {
    vi.mocked(prisma.carcasse.update).mockResolvedValue({} as any);
    vi.mocked(prisma.user.findUnique).mockResolvedValueOnce(requester);
    // 1er findUnique : contrôle "carcasse gelée par le SVI ?" ; 2e : notifyRequester.
    vi.mocked(prisma.carcasse.findUnique).mockResolvedValueOnce(baseCarcasse);
    vi.mocked(prisma.carcasse.findUnique).mockResolvedValueOnce(baseCarcasse);

    await runCarcasseModifRequestSideEffects(
      {
        saved: { ...newPending, status: CarcasseModificationRequestStatus.REJECTED } as any,
        isNew: false,
        transitionedTo: CarcasseModificationRequestStatus.REJECTED,
        justCancelled: false,
      },
      examinateur
    );

    const call = vi.mocked(prisma.carcasse.update).mock.calls[0][0];
    expect(call.where).toEqual({ zacharie_carcasse_id: 'ZC-1' });
    expect(call.data.deleted_at).toBeInstanceOf(Date);
  });

  test('NEW rejected après inspection SVI → carcasse conservée, refus seulement notifié', async () => {
    vi.mocked(prisma.user.findUnique).mockResolvedValueOnce(requester);
    vi.mocked(prisma.carcasse.findUnique).mockResolvedValueOnce({
      ...baseCarcasse,
      svi_ipm1_signed_at: new Date('2026-05-02T09:00:00Z'),
    });
    vi.mocked(prisma.carcasse.findUnique).mockResolvedValueOnce(baseCarcasse);

    await runCarcasseModifRequestSideEffects(
      {
        saved: { ...newPending, status: CarcasseModificationRequestStatus.REJECTED } as any,
        isNew: false,
        transitionedTo: CarcasseModificationRequestStatus.REJECTED,
        justCancelled: false,
      },
      examinateur
    );

    expect(prisma.carcasse.update).not.toHaveBeenCalled();
    expect(sendNotificationToUser).toHaveBeenCalledOnce();
  });

  test('RENAME rejected → no carcasse mutation, just notify', async () => {
    vi.mocked(prisma.user.findUnique).mockResolvedValueOnce(requester);
    vi.mocked(prisma.carcasse.findUnique).mockResolvedValueOnce(baseCarcasse);

    await runCarcasseModifRequestSideEffects(
      {
        saved: { ...renamePending, status: CarcasseModificationRequestStatus.REJECTED } as any,
        isNew: false,
        transitionedTo: CarcasseModificationRequestStatus.REJECTED,
        justCancelled: false,
      },
      examinateur
    );

    expect(prisma.carcasse.update).not.toHaveBeenCalled();
    expect(sendNotificationToUser).toHaveBeenCalledOnce();
  });
});

describe('runCarcasseModifRequestSideEffects — cancellation', () => {
  test('NEW cancelled → soft-deletes carcasse, no requester notification', async () => {
    vi.mocked(prisma.carcasse.update).mockResolvedValue({} as any);
    vi.mocked(prisma.carcasse.findUnique).mockResolvedValueOnce(baseCarcasse);

    await runCarcasseModifRequestSideEffects(
      {
        saved: newPending,
        isNew: false,
        transitionedTo: null,
        justCancelled: true,
      },
      examinateur
    );

    const call = vi.mocked(prisma.carcasse.update).mock.calls[0][0];
    expect(call.data.deleted_at).toBeInstanceOf(Date);
    expect(sendNotificationToUser).not.toHaveBeenCalled();
  });

  test('RENAME cancelled → rétablit le numéro de marquage précédent', async () => {
    vi.mocked(prisma.carcasse.update).mockResolvedValue({} as any);
    vi.mocked(prisma.carcasse.findUnique).mockResolvedValueOnce(baseCarcasse);

    await runCarcasseModifRequestSideEffects(
      {
        saved: renamePending,
        isNew: false,
        transitionedTo: null,
        justCancelled: true,
      },
      examinateur
    );

    const call = vi.mocked(prisma.carcasse.update).mock.calls[0][0];
    expect(call.data).toEqual({
      numero_bracelet: 'BR-OLD',
      version: { increment: 1 },
      version_user_id: expect.any(String),
    });
    expect(sendNotificationToUser).not.toHaveBeenCalled();
  });

  test('annulation après inspection SVI → aucune mutation de la carcasse', async () => {
    vi.mocked(prisma.carcasse.findUnique).mockResolvedValueOnce({
      ...baseCarcasse,
      svi_closed_at: new Date('2026-05-02T09:00:00Z'),
    });

    await runCarcasseModifRequestSideEffects(
      {
        saved: newPending,
        isNew: false,
        transitionedTo: null,
        justCancelled: true,
      },
      examinateur
    );

    expect(prisma.carcasse.update).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// Notification content
// ---------------------------------------------------------------------------

describe('notification content', () => {
  test('notifyExaminateur uses "Chasse du DD/MM" title + entity name + marquage swap', async () => {
    vi.mocked(prisma.carcasse.findUnique).mockResolvedValueOnce(baseCarcasse);
    vi.mocked(prisma.entity.findUnique).mockResolvedValueOnce({
      id: 'entity-etg',
      nom_d_usage: 'ETG de la Garenne',
    } as any);

    await runCarcasseModifRequestSideEffects(
      {
        saved: renamePending,
        isNew: true,
        transitionedTo: null,
        justCancelled: false,
      },
      examinateur
    );

    const call = vi.mocked(sendNotificationToUser).mock.calls[0][0];
    expect(call.title).toMatch(/^Chasse du \d{2}\/\d{2}$/);
    expect(call.email).toContain('ETG de la Garenne');
    expect(call.email).toContain('BR-NEW');
    expect(call.email).toContain('BR-OLD');
    expect(call.email).toContain('https://zacharie.beta.gouv.fr/app/chasseur/demandes-de-modification');
    expect(call.notificationLogAction).toBe(`MODIF_CREATED_${renamePending.id}`);
    // Le push est un wording à part : pas de lien, une phrase.
    expect(call.push.body).toContain('BR-NEW');
    expect(call.push.body).not.toContain('https://');
  });

  test('notifyExaminateur for NEW mentions espèce + marquage', async () => {
    vi.mocked(prisma.carcasse.findUnique).mockResolvedValueOnce({
      ...baseCarcasse,
      espece: 'Sanglier',
      numero_bracelet: 'BR-NEW-LOT',
    });
    vi.mocked(prisma.entity.findUnique).mockResolvedValueOnce({
      id: 'entity-etg',
      nom_d_usage: 'Collecteur Pro',
    } as any);

    await runCarcasseModifRequestSideEffects(
      {
        saved: newPending,
        isNew: true,
        transitionedTo: null,
        justCancelled: false,
      },
      examinateur
    );

    const call = vi.mocked(sendNotificationToUser).mock.calls[0][0];
    expect(call.email).toContain('Sanglier');
    expect(call.email).toContain('BR-NEW-LOT');
    expect(call.email).toContain('Collecteur Pro');
  });

  test('notifyRequester title = "Carcasse numéro X", body mentions examinateur + date + commune', async () => {
    vi.mocked(prisma.user.findUnique).mockResolvedValueOnce(requester);
    vi.mocked(prisma.carcasse.findUnique).mockResolvedValueOnce(baseCarcasse);

    await runCarcasseModifRequestSideEffects(
      {
        saved: { ...renamePending, status: CarcasseModificationRequestStatus.APPROVED } as any,
        isNew: false,
        transitionedTo: CarcasseModificationRequestStatus.APPROVED,
        justCancelled: false,
      },
      examinateur
    );

    const call = vi.mocked(sendNotificationToUser).mock.calls.find((c) => c[0].user.id === requester.id)?.[0];
    expect(call).toBeDefined();
    expect(call!.title).toMatch(/^Carcasse numéro /);
    expect(call!.email).toContain('Jean Dupont');
    expect(call!.email).toContain('Villette');
    expect(call!.email).toMatch(/confirmé/);
  });

  test('notifyRequester pour un refus de renommage dit que le numéro reste inchangé', async () => {
    vi.mocked(prisma.user.findUnique).mockResolvedValueOnce(requester);
    vi.mocked(prisma.carcasse.findUnique).mockResolvedValueOnce(baseCarcasse);

    await runCarcasseModifRequestSideEffects(
      {
        saved: {
          ...renamePending,
          status: CarcasseModificationRequestStatus.REJECTED,
          rejection_reason: 'je lis bien BR-OLD',
        } as any,
        isNew: false,
        transitionedTo: CarcasseModificationRequestStatus.REJECTED,
        justCancelled: false,
      },
      examinateur
    );

    const call = vi.mocked(sendNotificationToUser).mock.calls.find((c) => c[0].user.id === requester.id)?.[0];
    expect(call!.email).toMatch(/conteste/);
    expect(call!.email).toMatch(/reste celui que vous avez relevé/);
    expect(call!.email).toContain('je lis bien BR-OLD');
  });

  test('notifyRequester pour un refus de carcasse ajoutée dit "refusé"', async () => {
    vi.mocked(prisma.user.findUnique).mockResolvedValueOnce(requester);
    vi.mocked(prisma.carcasse.findUnique).mockResolvedValueOnce(baseCarcasse);
    vi.mocked(prisma.carcasse.findUnique).mockResolvedValueOnce(baseCarcasse);

    await runCarcasseModifRequestSideEffects(
      {
        saved: { ...newPending, status: CarcasseModificationRequestStatus.REJECTED } as any,
        isNew: false,
        transitionedTo: CarcasseModificationRequestStatus.REJECTED,
        justCancelled: false,
      },
      examinateur
    );

    const call = vi.mocked(sendNotificationToUser).mock.calls.find((c) => c[0].user.id === requester.id)?.[0];
    expect(call!.email).toMatch(/refusé/);
  });
});
