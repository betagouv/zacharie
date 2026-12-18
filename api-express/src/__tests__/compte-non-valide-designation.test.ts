import { describe, test, expect, vi, beforeEach } from 'vitest';
import { syncCarcasse } from '~/utils/sync-carcasse';
import { syncFei } from '~/utils/sync-fei';
import prisma from '~/prisma';
import { capture } from '~/third-parties/sentry';
import { EntityTypes, FeiOwnerRole, UserRoles } from '@prisma/client';
import type { User } from '@prisma/client';
import { SyncRejectedError } from '~/utils/sync-errors';
import { fakeSyncScope } from './fake-sync-scope';

vi.mock('~/third-parties/sentry', () => ({
  capture: vi.fn(),
  captureException: vi.fn(),
}));

// Un compte non validé (CFEI auto-déclaré) ne désigne que le premier détenteur de sa fiche : sinon il
// ferait envoyer « X vous a attribué la fiche » aux membres de n'importe quelle entité.

const scope = fakeSyncScope();

const compteNonValide = {
  id: 'user-non-valide',
  roles: [UserRoles.CHASSEUR],
  numero_cfei: 'CFEI-AUTO',
  activated: false,
  isZacharieAdmin: false,
} as unknown as User;

const compteValide = { ...compteNonValide, activated: true } as unknown as User;

const fei = {
  numero: 'FEI-1',
  deleted_at: null,
  examinateur_initial_user_id: compteNonValide.id,
  premier_detenteur_user_id: compteNonValide.id,
  premier_detenteur_entity_id: null,
} as any;

const carcasse = {
  zacharie_carcasse_id: 'ZC-1',
  fei_numero: 'FEI-1',
  numero_bracelet: 'BR-1',
  next_owner_user_id: null,
  next_owner_entity_id: null,
} as any;

const REJECTION = 'Votre compte doit être validé pour choisir ce destinataire';

function syncC(body: Record<string, unknown>, user = compteNonValide, existingCarcasse = carcasse) {
  return syncCarcasse(
    'FEI-1',
    'ZC-1',
    { fei_numero: 'FEI-1', next_owner_role: FeiOwnerRole.PREMIER_DETENTEUR, ...body } as any,
    user,
    scope,
    { existingFei: fei, existingCarcasse }
  );
}

function entityOfType(type: EntityTypes) {
  vi.mocked(prisma.entity.findUnique).mockResolvedValue({ type } as any);
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(prisma.carcasse.update).mockResolvedValue(carcasse);
  vi.mocked(prisma.carcasse.findFirst).mockResolvedValue(null);
  vi.mocked(prisma.entity.findMany).mockResolvedValue([]);
  vi.mocked(prisma.carcasseIntermediaire.findFirst).mockResolvedValue(null);
  vi.mocked(prisma.entityAndUserRelations.findFirst).mockResolvedValue({ id: 'rel' } as any);
  vi.mocked(prisma.userRelations.findFirst).mockResolvedValue(null);
});

describe('syncCarcasse — compte non validé', () => {
  test('ETG en prochain détenteur (rôle PREMIER_DETENTEUR) → rejet définitif, signalé à Sentry', async () => {
    entityOfType(EntityTypes.ETG);

    const promise = syncC({ next_owner_entity_id: 'etg-cible' });
    await expect(promise).rejects.toThrow(SyncRejectedError);
    await expect(promise).rejects.toThrow(REJECTION);
    expect(prisma.carcasse.update).not.toHaveBeenCalled();
    expect(capture).toHaveBeenCalledWith(
      expect.objectContaining({ message: expect.stringContaining('Compte non validé') }),
      expect.objectContaining({
        extra: expect.objectContaining({ designatedEntityId: 'etg-cible', kind: 'carcasse' }),
      })
    );
  });

  test('nouvelle carcasse vers une ETG → rejet avant toute création', async () => {
    entityOfType(EntityTypes.ETG);

    await expect(
      syncC({ numero_bracelet: 'BR-NEW', next_owner_entity_id: 'etg-cible' }, compteNonValide, null)
    ).rejects.toThrow(REJECTION);
    expect(prisma.carcasse.create).not.toHaveBeenCalled();
  });

  test('utilisateur quelconque en prochain détenteur → rejet', async () => {
    await expect(syncC({ next_owner_user_id: 'user-etg' })).rejects.toThrow(REJECTION);
    expect(prisma.userRelations.findFirst).toHaveBeenCalled();
    expect(prisma.carcasse.update).not.toHaveBeenCalled();
  });

  test('lui-même en premier détenteur → accepté', async () => {
    await syncC({ next_owner_user_id: compteNonValide.id, next_owner_entity_id: null });
    const updateCall = vi.mocked(prisma.carcasse.update).mock.calls[0][0];
    expect(updateCall.data.next_owner_user_id).toBe(compteNonValide.id);
  });

  test('chasseur ajouté par son email → accepté', async () => {
    vi.mocked(prisma.userRelations.findFirst).mockResolvedValue({ id: 'rel' } as any);
    await syncC({ next_owner_user_id: 'autre-chasseur' });
    const updateCall = vi.mocked(prisma.carcasse.update).mock.calls[0][0];
    expect(updateCall.data.next_owner_user_id).toBe('autre-chasseur');
  });

  test('association de chasse (entité PREMIER_DETENTEUR) → acceptée', async () => {
    entityOfType(EntityTypes.PREMIER_DETENTEUR);
    await syncC({ next_owner_user_id: compteNonValide.id, next_owner_entity_id: 'mon-asso' });
    const updateCall = vi.mocked(prisma.carcasse.update).mock.calls[0][0];
    expect(updateCall.data.next_owner_entity_id).toBe('mon-asso');
  });

  test('valeurs déjà enregistrées sur la carcasse → acceptées sans requête', async () => {
    await syncC({ next_owner_user_id: 'deja-la', next_owner_entity_id: 'entite-deja-la' }, compteNonValide, {
      ...carcasse,
      next_owner_user_id: 'deja-la',
      next_owner_entity_id: 'entite-deja-la',
    });
    expect(prisma.entity.findUnique).not.toHaveBeenCalled();
    expect(prisma.carcasse.update).toHaveBeenCalled();
  });

  test('compte validé : ETG acceptée', async () => {
    entityOfType(EntityTypes.ETG);
    await syncC({ next_owner_role: FeiOwnerRole.ETG, next_owner_entity_id: 'etg-cible' }, compteValide);
    const updateCall = vi.mocked(prisma.carcasse.update).mock.calls[0][0];
    expect(updateCall.data.next_owner_entity_id).toBe('etg-cible');
    expect(capture).not.toHaveBeenCalled();
  });
});

describe('syncCarcasse — partage entre chasseurs, compte non validé', () => {
  const PARTAGE_REJECTION = 'Votre compte doit être validé avant de pouvoir partager une fiche';
  const ami = { prenom: 'Ami', nom_de_famille: 'Chasseur', email: 'ami@example.fr' };

  test('nouveau partage → refusé, rien écrit', async () => {
    const promise = syncC({
      partage_entre_chasseurs_at: new Date(),
      partage_entre_chasseurs_destinataires: [ami],
    });
    await expect(promise).rejects.toThrow(PARTAGE_REJECTION);
    // erreur transitoire : la carcasse repart dès que le compte est activé
    await expect(promise).rejects.not.toThrow(SyncRejectedError);
    expect(prisma.carcasse.update).not.toHaveBeenCalled();
  });

  test('nouvel email ajouté à un partage existant → refusé', async () => {
    await expect(
      syncC(
        { partage_entre_chasseurs_destinataires: [ami, { ...ami, email: 'autre@example.fr' }] },
        compteNonValide,
        { ...carcasse, partage_entre_chasseurs_at: new Date(), partage_entre_chasseurs_emails: [ami.email] }
      )
    ).rejects.toThrow(PARTAGE_REJECTION);
  });

  test('partage déjà fait avant une désactivation, renvoyé tel quel → accepté', async () => {
    const partageAt = new Date();
    await syncC(
      { partage_entre_chasseurs_at: partageAt, partage_entre_chasseurs_destinataires: [ami] },
      compteNonValide,
      { ...carcasse, partage_entre_chasseurs_at: partageAt, partage_entre_chasseurs_emails: [ami.email] }
    );
    expect(prisma.carcasse.update).toHaveBeenCalled();
  });

  test('sans partage (liste vide) → accepté', async () => {
    await syncC({ partage_entre_chasseurs_at: null, partage_entre_chasseurs_destinataires: [] });
    expect(prisma.carcasse.update).toHaveBeenCalled();
  });

  test('compte validé : partage accepté', async () => {
    await syncC(
      { partage_entre_chasseurs_at: new Date(), partage_entre_chasseurs_destinataires: [ami] },
      compteValide
    );
    expect(prisma.carcasse.update).toHaveBeenCalled();
  });
});

describe('syncFei — compte non validé', () => {
  function syncF(body: Record<string, unknown>) {
    vi.mocked(prisma.fei.findUnique).mockResolvedValue(fei);
    vi.mocked(prisma.fei.update).mockResolvedValue(fei);
    return syncFei('FEI-1', { numero: 'FEI-1', ...body } as any, compteNonValide, scope);
  }

  test('ETG en premier détenteur de la fiche → rejet définitif, signalé à Sentry', async () => {
    entityOfType(EntityTypes.ETG);

    const promise = syncF({ premier_detenteur_entity_id: 'etg-cible' });
    await expect(promise).rejects.toThrow(SyncRejectedError);
    await expect(promise).rejects.toThrow(REJECTION);
    expect(prisma.fei.update).not.toHaveBeenCalled();
    expect(capture).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ extra: expect.objectContaining({ kind: 'fei', numero: 'FEI-1' }) })
    );
  });

  test('association de chasse en premier détenteur → acceptée', async () => {
    entityOfType(EntityTypes.PREMIER_DETENTEUR);
    await syncF({ premier_detenteur_entity_id: 'mon-asso' });
    const updateCall = vi.mocked(prisma.fei.update).mock.calls[0][0];
    expect(updateCall.data.premier_detenteur_entity_id).toBe('mon-asso');
  });
});
