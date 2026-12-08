import { describe, test, expect, vi, beforeEach } from 'vitest';
import { syncCarcasse } from '~/utils/sync-carcasse';
import prisma from '~/prisma';
import { EntityTypes, UserRoles } from '@prisma/client';
import type { User } from '@prisma/client';
import { SyncRejectedError } from '~/utils/sync-errors';
import { fakeSyncScope } from './fake-sync-scope';
import { syncFei } from '~/utils/sync-fei';

// Une entité désignée sur une carcasse est ensuite renvoyée par GET /carcasse et /user/my-relations :
// un utilisateur ne doit pas pouvoir y écrire l'id d'une entité confidentielle qu'il ne connaît pas.

const scope = fakeSyncScope();

const chasseur = {
  id: 'user-chasseur',
  roles: [UserRoles.CHASSEUR],
  activated: true,
  isZacharieAdmin: false,
} as unknown as User;

const fei = {
  numero: 'FEI-1',
  deleted_at: null,
  examinateur_initial_user_id: 'user-chasseur',
  premier_detenteur_user_id: 'user-chasseur',
  premier_detenteur_entity_id: 'asso-de-la-fiche',
} as any;

const carcasse = {
  zacharie_carcasse_id: 'ZC-1',
  fei_numero: 'FEI-1',
  numero_bracelet: 'BR-1',
  next_owner_entity_id: null,
} as any;

const REJECTION = 'Vous ne pouvez pas choisir cette entité';

function sync(body: Record<string, unknown>, existingCarcasse = carcasse) {
  return syncCarcasse('FEI-1', 'ZC-1', { fei_numero: 'FEI-1', ...body } as any, chasseur, scope, {
    existingFei: fei,
    existingCarcasse,
  });
}

function entityOfType(type: EntityTypes) {
  vi.mocked(prisma.entity.findUnique).mockResolvedValue({ type } as any);
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(prisma.carcasse.update).mockResolvedValue(carcasse);
  vi.mocked(prisma.entity.findMany).mockResolvedValue([]);
  vi.mocked(prisma.carcasse.findFirst).mockResolvedValue(null);
  vi.mocked(prisma.carcasseIntermediaire.findFirst).mockResolvedValue(null);
  vi.mocked(prisma.entityAndUserRelations.findFirst).mockResolvedValue(null);
});

describe('syncCarcasse — entité désignée (next/current/prev owner, SVI)', () => {
  test('commerce inconnu de l’utilisateur et absent de la fiche → rejet, rien n’est écrit', async () => {
    entityOfType(EntityTypes.COMMERCE_DE_DETAIL);

    const promise = sync({ next_owner_entity_id: 'commerce-confidentiel' });
    await expect(promise).rejects.toThrow(SyncRejectedError);
    await expect(promise).rejects.toThrow(REJECTION);
    expect(prisma.carcasse.update).not.toHaveBeenCalled();
    expect(prisma.entityAndUserRelations.create).not.toHaveBeenCalled();
  });

  test.each([EntityTypes.CCG, EntityTypes.PREMIER_DETENTEUR, EntityTypes.CONSOMMATEUR_FINAL])(
    '%s inconnu en current_owner_entity_id ou prev_owner_entity_id → rejet',
    async (type) => {
      entityOfType(type);
      await expect(sync({ current_owner_entity_id: 'entite-confidentielle' })).rejects.toThrow(REJECTION);
      await expect(sync({ prev_owner_entity_id: 'entite-confidentielle' })).rejects.toThrow(REJECTION);
      expect(prisma.carcasse.update).not.toHaveBeenCalled();
    }
  );

  test.each([EntityTypes.ETG, EntityTypes.COLLECTEUR_PRO, EntityTypes.SVI])(
    '%s est public : accepté sans relation',
    async (type) => {
      entityOfType(type);
      await sync({ next_owner_entity_id: 'etablissement-public', svi_entity_id: 'etablissement-public' });
      const updateCall = vi.mocked(prisma.carcasse.update).mock.calls[0][0];
      expect(updateCall.data.next_owner_entity_id).toBe('etablissement-public');
    }
  );

  test('partenaire enregistré par l’utilisateur (relation existante) → accepté', async () => {
    entityOfType(EntityTypes.COMMERCE_DE_DETAIL);
    vi.mocked(prisma.entityAndUserRelations.findFirst).mockResolvedValue({ id: 'rel' } as any);

    await sync({ next_owner_entity_id: 'mon-partenaire' });

    expect(prisma.entityAndUserRelations.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { owner_id: chasseur.id, entity_id: 'mon-partenaire', deleted_at: null },
      })
    );
    const updateCall = vi.mocked(prisma.carcasse.update).mock.calls[0][0];
    expect(updateCall.data.next_owner_entity_id).toBe('mon-partenaire');
  });

  test('entité déjà sur une autre carcasse de la fiche → acceptée', async () => {
    entityOfType(EntityTypes.COMMERCE_DE_DETAIL);
    vi.mocked(prisma.carcasse.findFirst).mockResolvedValue({ zacharie_carcasse_id: 'ZC-2' } as any);

    await sync({ next_owner_entity_id: 'commerce-de-la-fiche' });

    expect(prisma.carcasse.update).toHaveBeenCalled();
  });

  test('entité déjà intermédiaire sur la fiche → acceptée', async () => {
    entityOfType(EntityTypes.COMMERCE_DE_DETAIL);
    vi.mocked(prisma.carcasseIntermediaire.findFirst).mockResolvedValue({ intermediaire_id: 'i' } as any);

    await sync({ next_owner_entity_id: 'intermediaire-de-la-fiche' });

    expect(prisma.carcasse.update).toHaveBeenCalled();
  });

  test('premier détenteur de la fiche (renvoi à l’association) → accepté sans requête', async () => {
    await sync({ next_owner_entity_id: 'asso-de-la-fiche' });

    expect(prisma.entity.findUnique).not.toHaveBeenCalled();
    expect(prisma.carcasse.update).toHaveBeenCalled();
  });

  test('valeur inchangée (carcasse renvoyée telle que reçue) → pas de contrôle', async () => {
    const carcasseChezLeCommerce = { ...carcasse, next_owner_entity_id: 'commerce-confidentiel' };

    await sync({ next_owner_entity_id: 'commerce-confidentiel' }, carcasseChezLeCommerce);

    expect(prisma.entity.findUnique).not.toHaveBeenCalled();
    expect(prisma.carcasse.update).toHaveBeenCalled();
  });
});

describe('syncCarcasse — premier détenteur et dépôt désignés', () => {
  test('association inconnue en premier_detenteur_entity_id (examinateur) → rejet', async () => {
    entityOfType(EntityTypes.PREMIER_DETENTEUR);
    await expect(sync({ premier_detenteur_entity_id: 'asso-confidentielle' })).rejects.toThrow(REJECTION);
    expect(prisma.carcasse.update).not.toHaveBeenCalled();
  });

  test('association de la fiche, copiée sur la carcasse → acceptée sans requête', async () => {
    await sync({ premier_detenteur_entity_id: 'asso-de-la-fiche' });
    expect(prisma.entity.findUnique).not.toHaveBeenCalled();
    expect(vi.mocked(prisma.carcasse.update).mock.calls[0][0].data.premier_detenteur_entity_id).toBe(
      'asso-de-la-fiche'
    );
  });

  test('CCG inconnu en dépôt (premier détenteur) → rejet', async () => {
    entityOfType(EntityTypes.CCG);
    await expect(sync({ premier_detenteur_depot_entity_id: 'ccg-confidentiel' })).rejects.toThrow(REJECTION);
    expect(prisma.carcasse.update).not.toHaveBeenCalled();
  });

  test('entité confidentielle inconnue en prochain détenteur (premier détenteur) → rejet', async () => {
    entityOfType(EntityTypes.PREMIER_DETENTEUR);
    await expect(
      sync({ premier_detenteur_prochain_detenteur_id_cache: 'asso-confidentielle' })
    ).rejects.toThrow(REJECTION);
    expect(prisma.carcasse.update).not.toHaveBeenCalled();
  });

  test('ETG en prochain détenteur (premier détenteur) → accepté', async () => {
    entityOfType(EntityTypes.ETG);
    await sync({ premier_detenteur_prochain_detenteur_id_cache: 'etg-public' });
    expect(
      vi.mocked(prisma.carcasse.update).mock.calls[0][0].data.premier_detenteur_prochain_detenteur_id_cache
    ).toBe('etg-public');
  });

  test('son propre CCG en dépôt (relation CAN_TRANSMIT) → accepté', async () => {
    entityOfType(EntityTypes.CCG);
    vi.mocked(prisma.entityAndUserRelations.findFirst).mockResolvedValue({ id: 'rel-ccg' } as any);
    await sync({ premier_detenteur_depot_entity_id: 'mon-ccg' });
    expect(vi.mocked(prisma.carcasse.update).mock.calls[0][0].data.premier_detenteur_depot_entity_id).toBe(
      'mon-ccg'
    );
  });

  test('dépôt déjà sur une autre carcasse de la fiche → accepté', async () => {
    entityOfType(EntityTypes.CCG);
    vi.mocked(prisma.carcasse.findFirst).mockResolvedValue({ zacharie_carcasse_id: 'ZC-2' } as any);
    await sync({ premier_detenteur_depot_entity_id: 'ccg-de-la-fiche' });
    const onFicheArgs = vi.mocked(prisma.carcasse.findFirst).mock.calls[0][0] as any;
    expect(onFicheArgs.where.OR).toContainEqual({ premier_detenteur_depot_entity_id: 'ccg-de-la-fiche' });
    expect(prisma.carcasse.update).toHaveBeenCalled();
  });

  test('ETG ou collecteur qui renvoie la carcasse reçue : premier détenteur et dépôt inchangés, pas de contrôle', async () => {
    const carcasseRecue = {
      ...carcasse,
      premier_detenteur_entity_id: 'asso-de-la-fiche',
      premier_detenteur_depot_entity_id: 'ccg-du-premier-detenteur',
    };
    const etgScope = fakeSyncScope({ isFeiOwner: () => false, isPremierDetenteur: () => false });
    await syncCarcasse(
      'FEI-1',
      'ZC-1',
      {
        fei_numero: 'FEI-1',
        premier_detenteur_entity_id: 'asso-de-la-fiche',
        premier_detenteur_depot_entity_id: 'ccg-du-premier-detenteur',
      } as any,
      chasseur,
      etgScope,
      { existingFei: fei, existingCarcasse: carcasseRecue }
    );
    expect(prisma.entity.findUnique).not.toHaveBeenCalled();
    expect(prisma.carcasse.update).toHaveBeenCalled();
  });

  test('un détenteur aval ne peut pas écrire ces champs : sa valeur est ignorée, sans contrôle ni rejet', async () => {
    const etgScope = fakeSyncScope({ isFeiOwner: () => false, isPremierDetenteur: () => false });
    await syncCarcasse(
      'FEI-1',
      'ZC-1',
      {
        fei_numero: 'FEI-1',
        premier_detenteur_entity_id: 'asso-confidentielle',
        premier_detenteur_depot_entity_id: 'ccg-confidentiel',
      } as any,
      chasseur,
      etgScope,
      { existingFei: fei, existingCarcasse: carcasse }
    );
    expect(prisma.entity.findUnique).not.toHaveBeenCalled();
    const data = vi.mocked(prisma.carcasse.update).mock.calls[0][0].data;
    expect(data.premier_detenteur_entity_id).toBe('asso-de-la-fiche');
    expect(data.premier_detenteur_depot_entity_id).toBeUndefined();
  });
});

describe('syncFei — premier détenteur désigné', () => {
  const examinateur = { ...chasseur, numero_cfei: 'CFEI-1' } as unknown as User;
  const existingFei = { ...fei, premier_detenteur_entity_id: null, version: 0 };

  function syncFiche(premier_detenteur_entity_id: string, current: any = existingFei) {
    vi.mocked(prisma.fei.findUnique).mockResolvedValue(current);
    vi.mocked(prisma.fei.update).mockResolvedValue({ ...current, premier_detenteur_entity_id });
    vi.mocked(prisma.fei.create).mockResolvedValue({ ...fei, premier_detenteur_entity_id });
    return syncFei('FEI-1', { numero: 'FEI-1', premier_detenteur_entity_id } as any, examinateur, scope);
  }

  test('association dont l’examinateur n’est pas membre → rejet, fiche non écrite', async () => {
    entityOfType(EntityTypes.PREMIER_DETENTEUR);
    await expect(syncFiche('asso-confidentielle')).rejects.toThrow(REJECTION);
    expect(prisma.fei.update).not.toHaveBeenCalled();
  });

  test('association dont l’examinateur est membre → acceptée', async () => {
    entityOfType(EntityTypes.PREMIER_DETENTEUR);
    vi.mocked(prisma.entityAndUserRelations.findFirst).mockResolvedValue({ id: 'rel-membre' } as any);
    await syncFiche('mon-asso');
    expect(prisma.entityAndUserRelations.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { owner_id: examinateur.id, entity_id: 'mon-asso', deleted_at: null },
      })
    );
    expect(vi.mocked(prisma.fei.update).mock.calls[0][0].data.premier_detenteur_entity_id).toBe('mon-asso');
  });

  test('nouvelle fiche créée hors ligne avec son association → acceptée', async () => {
    entityOfType(EntityTypes.PREMIER_DETENTEUR);
    vi.mocked(prisma.entityAndUserRelations.findFirst).mockResolvedValue({ id: 'rel-membre' } as any);
    await syncFiche('mon-asso', null);
    expect(prisma.fei.create).toHaveBeenCalled();
  });

  test('valeur inchangée → pas de contrôle', async () => {
    await syncFiche('asso-de-la-fiche', { ...existingFei, premier_detenteur_entity_id: 'asso-de-la-fiche' });
    expect(prisma.entity.findUnique).not.toHaveBeenCalled();
    expect(prisma.fei.update).toHaveBeenCalled();
  });
});
