import { describe, test, expect, vi, beforeEach } from 'vitest';
import {
  CarcasseModificationRequestStatus,
  CarcasseModificationRequestType,
  FeiOwnerRole,
  Prisma,
  UserRoles,
} from '@prisma/client';
import type { User } from '@prisma/client';
import prisma from '~/prisma';
import { syncFei } from '~/utils/sync-fei';
import { syncCarcasse } from '~/utils/sync-carcasse';
import { syncCarcasseIntermediaire } from '~/utils/sync-carcasse-intermediaire';
import { syncCarcasseModifRequest } from '~/utils/sync-carcasse-modification-request';
import { createSyncScope } from '~/utils/sync-scope';

// Cloisonnement en écriture (lot 3 de l'audit) : avant, tout compte activé pouvait écraser la
// fiche, la carcasse ou l'intermédiaire d'un tiers en connaissant son identifiant. Ces tests
// construisent un vrai `SyncScope` (pas de mock) contre un prisma mocké.

const attaquant = {
  id: 'user-etg-2',
  roles: [UserRoles.ETG],
  activated: true,
  isZacharieAdmin: false,
} as unknown as User;

const proprietaire = {
  id: 'user-chasseur-1',
  roles: [UserRoles.CHASSEUR],
  numero_cfei: 'CFEI-1',
  activated: true,
  isZacharieAdmin: false,
} as unknown as User;

// Fiche d'un tiers : ni créée, ni examinée, ni détenue par l'attaquant.
const feiTierce = {
  numero: 'FEI-VICTIME',
  deleted_at: null,
  created_by_user_id: proprietaire.id,
  examinateur_initial_user_id: proprietaire.id,
  premier_detenteur_user_id: proprietaire.id,
  premier_detenteur_entity_id: 'entity-asso',
} as any;

const carcasseTierce = {
  zacharie_carcasse_id: 'ZC-VICTIME',
  fei_numero: 'FEI-VICTIME',
  numero_bracelet: 'BR-VICTIME',
  deleted_at: null,
} as any;

beforeEach(() => {
  vi.clearAllMocks();
  // L'attaquant appartient bien à une entité — ce n'est pas ce qui doit le bloquer.
  vi.mocked(prisma.entityAndUserRelations.findMany).mockResolvedValue([{ entity_id: 'entity-etg-2' }] as any);
  // Aucune carcasse de la fiche tierce n'est dans son périmètre.
  vi.mocked(prisma.carcasse.findMany).mockResolvedValue([]);
  vi.mocked(prisma.carcasse.count).mockResolvedValue(0);
});

describe('syncFei — écriture sur une fiche tierce', () => {
  test('un utilisateur sans lien avec la fiche ne peut pas la modifier', async () => {
    vi.mocked(prisma.fei.findUnique).mockResolvedValueOnce(feiTierce);

    await expect(
      syncFei(
        'FEI-VICTIME',
        { numero: 'FEI-VICTIME', commune_mise_a_mort: 'Hacked' } as any,
        attaquant,
        await createSyncScope(attaquant)
      )
    ).rejects.toThrow("Vous n'avez pas accès à cette fiche");

    expect(prisma.fei.update).not.toHaveBeenCalled();
  });

  test("l'examinateur initial de la fiche peut la modifier", async () => {
    vi.mocked(prisma.fei.findUnique).mockResolvedValueOnce(feiTierce);
    vi.mocked(prisma.fei.update).mockResolvedValueOnce(feiTierce);

    await syncFei(
      'FEI-VICTIME',
      { numero: 'FEI-VICTIME', commune_mise_a_mort: 'Ma commune' } as any,
      proprietaire,
      await createSyncScope(proprietaire)
    );

    expect(prisma.fei.update).toHaveBeenCalled();
  });

  test('un détenteur suivant (≥1 carcasse dans son périmètre) peut la modifier', async () => {
    vi.mocked(prisma.fei.findUnique).mockResolvedValueOnce(feiTierce);
    vi.mocked(prisma.carcasse.count).mockResolvedValue(3);
    vi.mocked(prisma.fei.update).mockResolvedValueOnce(feiTierce);

    await syncFei(
      'FEI-VICTIME',
      { numero: 'FEI-VICTIME', commune_mise_a_mort: 'Villette' } as any,
      attaquant,
      await createSyncScope(attaquant)
    );

    expect(prisma.fei.update).toHaveBeenCalled();
  });
});

describe("syncFei — asso désignée premier détenteur, fiche encore chez l'examinateur", () => {
  // Le périmètre de lecture n'ouvre la fiche aux membres de l'asso désignée qu'une fois celle-ci
  // sortie de l'examinateur initial (`current_owner_role != EXAMINATEUR_INITIAL` dans
  // `getCarcasseAccessWhere`). L'écriture doit s'aligner : la désignation seule ne suffit pas.
  const membreAsso = {
    id: 'user-asso',
    roles: [UserRoles.CHASSEUR],
    activated: true,
    isZacharieAdmin: false,
  } as unknown as User;

  beforeEach(() => {
    vi.mocked(prisma.entityAndUserRelations.findMany).mockResolvedValue([
      { entity_id: 'entity-asso' },
    ] as any);
  });

  test('désignée mais pas encore transmise : aucune carcasse dans le périmètre → écriture refusée', async () => {
    vi.mocked(prisma.fei.findUnique).mockResolvedValueOnce(feiTierce);
    // La fiche est encore chez l'examinateur : le WHERE de lecture ne matche aucune carcasse.
    vi.mocked(prisma.carcasse.count).mockResolvedValue(0);

    await expect(
      syncFei(
        'FEI-VICTIME',
        { numero: 'FEI-VICTIME', commune_mise_a_mort: 'Hacked' } as any,
        membreAsso,
        await createSyncScope(membreAsso)
      )
    ).rejects.toThrow("Vous n'avez pas accès à cette fiche");

    expect(prisma.fei.update).not.toHaveBeenCalled();
  });

  test('une fois la fiche transmise, ses carcasses entrent dans le périmètre → écriture permise', async () => {
    vi.mocked(prisma.fei.findUnique).mockResolvedValueOnce(feiTierce);
    vi.mocked(prisma.carcasse.count).mockResolvedValue(4);
    vi.mocked(prisma.fei.update).mockResolvedValueOnce(feiTierce);

    await syncFei(
      'FEI-VICTIME',
      { numero: 'FEI-VICTIME', commune_mise_a_mort: 'Villette' } as any,
      membreAsso,
      await createSyncScope(membreAsso)
    );

    expect(prisma.fei.update).toHaveBeenCalled();
    // Le décompte porte bien la condition de sortie de l'examinateur initial, et celle de son
    // compte activé.
    const countArgs = vi.mocked(prisma.carcasse.count).mock.calls[0][0];
    expect(countArgs?.where).toMatchObject({
      fei_numero: 'FEI-VICTIME',
      OR: expect.arrayContaining([
        expect.objectContaining({
          Fei: { FeiExaminateurInitialUser: { activated: true } },
          OR: expect.arrayContaining([
            expect.objectContaining({
              premier_detenteur_entity_id: { in: ['entity-asso'] },
              current_owner_role: { not: FeiOwnerRole.EXAMINATEUR_INITIAL },
            }),
          ]),
        }),
      ]),
    });
  });

  test('la désignation ne donne pas non plus la main sur les colonnes de rattachement', async () => {
    vi.mocked(prisma.fei.findUnique).mockResolvedValueOnce(feiTierce);
    vi.mocked(prisma.carcasse.count).mockResolvedValue(4);
    vi.mocked(prisma.fei.update).mockResolvedValueOnce(feiTierce);

    await syncFei(
      'FEI-VICTIME',
      { numero: 'FEI-VICTIME', premier_detenteur_user_id: membreAsso.id } as any,
      membreAsso,
      await createSyncScope(membreAsso)
    );

    const updateArgs = vi.mocked(prisma.fei.update).mock.calls[0][0];
    expect(updateArgs.data).not.toHaveProperty('premier_detenteur_user_id');
  });
});

describe('syncFei — auto-attribution des colonnes de rattachement', () => {
  // `canWriteFei` accorde l'écriture sur ces colonnes-là : un détenteur aval qui les réécrit se
  // donne un accès à la fiche que la fin du circuit ne lui retirera plus.
  test("un détenteur aval ne peut pas s'inscrire comme premier détenteur", async () => {
    vi.mocked(prisma.fei.findUnique).mockResolvedValueOnce(feiTierce);
    // Il détient une carcasse de la fiche : c'est par là qu'il obtient le droit d'écrire.
    vi.mocked(prisma.carcasse.count).mockResolvedValue(1);
    vi.mocked(prisma.fei.update).mockResolvedValueOnce(feiTierce);

    await syncFei(
      'FEI-VICTIME',
      {
        numero: 'FEI-VICTIME',
        commune_mise_a_mort: 'Villette',
        premier_detenteur_entity_id: 'entity-etg-2',
        premier_detenteur_name_cache: 'ETG 2',
      } as any,
      attaquant,
      await createSyncScope(attaquant)
    );

    // La fiche n'est pas rejetée, les colonnes de rattachement sont ignorées — dont le name cache,
    // qui est la valeur affichée partout dans l'app.
    const updateArgs = vi.mocked(prisma.fei.update).mock.calls[0][0];
    expect(updateArgs.data).not.toHaveProperty('commune_mise_a_mort');
    expect(updateArgs.data).not.toHaveProperty('premier_detenteur_entity_id');
    expect(updateArgs.data).not.toHaveProperty('premier_detenteur_name_cache');
  });

  test('renvoyer ces colonnes inchangées ne bloque pas la synchro', async () => {
    vi.mocked(prisma.fei.findUnique).mockResolvedValueOnce(feiTierce);
    vi.mocked(prisma.carcasse.count).mockResolvedValue(1);
    vi.mocked(prisma.fei.update).mockResolvedValueOnce(feiTierce);

    await syncFei(
      'FEI-VICTIME',
      {
        numero: 'FEI-VICTIME',
        commune_mise_a_mort: 'Villette',
        premier_detenteur_entity_id: 'entity-asso',
        examinateur_initial_user_id: proprietaire.id,
      } as any,
      attaquant,
      await createSyncScope(attaquant)
    );

    expect(prisma.fei.update).toHaveBeenCalled();
  });

  // L'approbation de mise sur le marché est la signature réglementaire de l'examinateur initial.
  // Contrairement aux refus, cette écriture-là réussit silencieusement : rien ne la signalerait.
  test("un détenteur aval ne peut pas signer l'approbation de mise sur le marché", async () => {
    vi.mocked(prisma.fei.findUnique).mockResolvedValueOnce(feiTierce);
    vi.mocked(prisma.carcasse.count).mockResolvedValue(1);
    vi.mocked(prisma.fei.update).mockResolvedValueOnce(feiTierce);

    await syncFei(
      'FEI-VICTIME',
      {
        numero: 'FEI-VICTIME',
        commune_mise_a_mort: 'Villette',
        examinateur_initial_approbation_mise_sur_le_marche: true,
        examinateur_initial_date_approbation_mise_sur_le_marche: '2026-04-22T10:00:00Z',
      } as any,
      attaquant,
      await createSyncScope(attaquant)
    );

    const updateArgs = vi.mocked(prisma.fei.update).mock.calls[0][0];
    expect(updateArgs.data).not.toHaveProperty('examinateur_initial_approbation_mise_sur_le_marche');
    expect(updateArgs.data).not.toHaveProperty('examinateur_initial_date_approbation_mise_sur_le_marche');
  });

  test("l'examinateur initial signe son approbation", async () => {
    vi.mocked(prisma.fei.findUnique).mockResolvedValueOnce(feiTierce);
    vi.mocked(prisma.fei.update).mockResolvedValueOnce(feiTierce);

    await syncFei(
      'FEI-VICTIME',
      { numero: 'FEI-VICTIME', examinateur_initial_approbation_mise_sur_le_marche: true } as any,
      proprietaire,
      await createSyncScope(proprietaire)
    );

    const updateArgs = vi.mocked(prisma.fei.update).mock.calls[0][0];
    expect(updateArgs.data).toMatchObject({ examinateur_initial_approbation_mise_sur_le_marche: true });
  });

  // Quand une asso est désignée premier détenteur, c'est un de ses membres qui valide, et il n'est
  // rattaché à la fiche que par son entité — `isFeiOwner` seul l'aurait bloqué à tort.
  test("un membre de l'asso désignée premier détenteur signe l'approbation", async () => {
    const membreAsso = {
      id: 'user-chasseur-asso',
      roles: [UserRoles.CHASSEUR],
      activated: true,
      isZacharieAdmin: false,
    } as unknown as User;
    vi.mocked(prisma.entityAndUserRelations.findMany).mockResolvedValue([
      { entity_id: 'entity-asso' },
    ] as any);
    vi.mocked(prisma.fei.findUnique).mockResolvedValueOnce(feiTierce);
    vi.mocked(prisma.carcasse.count).mockResolvedValue(1);
    vi.mocked(prisma.fei.update).mockResolvedValueOnce(feiTierce);

    await syncFei(
      'FEI-VICTIME',
      { numero: 'FEI-VICTIME', examinateur_initial_approbation_mise_sur_le_marche: true } as any,
      membreAsso,
      await createSyncScope(membreAsso)
    );

    const updateArgs = vi.mocked(prisma.fei.update).mock.calls[0][0];
    expect(updateArgs.data).toMatchObject({ examinateur_initial_approbation_mise_sur_le_marche: true });
  });

  test('le premier détenteur désigné, lui, peut les modifier', async () => {
    vi.mocked(prisma.fei.findUnique).mockResolvedValueOnce(feiTierce);
    vi.mocked(prisma.fei.update).mockResolvedValueOnce(feiTierce);

    await syncFei(
      'FEI-VICTIME',
      { numero: 'FEI-VICTIME', premier_detenteur_user_id: proprietaire.id } as any,
      proprietaire,
      await createSyncScope(proprietaire)
    );

    expect(prisma.fei.update).toHaveBeenCalled();
  });
});

describe("syncCarcasse — auto-attribution de l'examen initial", () => {
  // `examinateur_initial_user_id` commande l'approbation des demandes de modification : se
  // l'attribuer revient à approuver ses propres demandes.
  test("un détenteur aval ne peut pas s'attribuer l'examen initial", async () => {
    vi.mocked(prisma.fei.findUnique).mockResolvedValueOnce(feiTierce);
    vi.mocked(prisma.carcasse.findFirst).mockResolvedValueOnce(carcasseTierce);
    vi.mocked(prisma.carcasse.findMany).mockResolvedValue([{ zacharie_carcasse_id: 'ZC-VICTIME' }] as any);
    vi.mocked(prisma.carcasse.update).mockResolvedValueOnce(carcasseTierce);

    await syncCarcasse(
      'FEI-VICTIME',
      'ZC-VICTIME',
      { fei_numero: 'FEI-VICTIME', examinateur_initial_user_id: attaquant.id } as any,
      attaquant,
      await createSyncScope(attaquant)
    );

    // La colonne suit la fiche, pas le corps de la requête.
    const updateArgs = vi.mocked(prisma.carcasse.update).mock.calls[0][0];
    expect(updateArgs.data).toMatchObject({ examinateur_initial_user_id: proprietaire.id });
  });

  test('recopier la valeur de la fiche reste possible (carcasse manquante ajoutée à la réception)', async () => {
    vi.mocked(prisma.fei.findUnique).mockResolvedValueOnce(feiTierce);
    vi.mocked(prisma.carcasse.findFirst).mockResolvedValueOnce(null);
    vi.mocked(prisma.carcasse.count).mockResolvedValue(1);
    vi.mocked(prisma.carcasse.create).mockResolvedValueOnce({
      ...carcasseTierce,
      examinateur_initial_user_id: null,
    } as any);
    vi.mocked(prisma.carcasse.update).mockResolvedValueOnce(carcasseTierce);

    await syncCarcasse(
      'FEI-VICTIME',
      'ZC-VICTIME',
      {
        fei_numero: 'FEI-VICTIME',
        numero_bracelet: 'BR-VICTIME',
        examinateur_initial_user_id: proprietaire.id,
      } as any,
      attaquant,
      await createSyncScope(attaquant)
    );

    expect(prisma.carcasse.update).toHaveBeenCalled();
  });
});

describe('examinateur initial — fixé à la création, jamais réécrit par la synchro', () => {
  // Premier détenteur désigné, distinct de l'examinateur : `isFeiOwner` lui ouvre les colonnes de
  // rattachement, mais l'examinateur initial n'en fait pas partie.
  const premierDetenteur = {
    id: 'user-pd',
    roles: [UserRoles.CHASSEUR],
    numero_cfei: 'CFEI-PD',
    activated: true,
    isZacharieAdmin: false,
  } as unknown as User;
  const feiAvecPd = { ...feiTierce, premier_detenteur_user_id: premierDetenteur.id } as any;

  test("désigné mais examen pas encore certifié : il ne lit aucune carcasse → n'écrit pas la fiche", async () => {
    vi.mocked(prisma.fei.findUnique).mockResolvedValueOnce(feiAvecPd);
    vi.mocked(prisma.carcasse.count).mockResolvedValue(0);

    await expect(
      syncFei(
        'FEI-VICTIME',
        { numero: 'FEI-VICTIME', commune_mise_a_mort: 'Hacked' } as any,
        premierDetenteur,
        await createSyncScope(premierDetenteur)
      )
    ).rejects.toThrow("Vous n'avez pas accès à cette fiche");
    expect(prisma.fei.update).not.toHaveBeenCalled();
  });

  test("désigné mais examen pas encore certifié : il n'ajoute pas de carcasse à la fiche", async () => {
    vi.mocked(prisma.fei.findUnique).mockResolvedValueOnce(feiAvecPd);
    vi.mocked(prisma.carcasse.findFirst).mockResolvedValueOnce(null);
    vi.mocked(prisma.carcasse.count).mockResolvedValue(0);

    await expect(
      syncCarcasse(
        'FEI-VICTIME',
        'ZC-NOUVELLE',
        { fei_numero: 'FEI-VICTIME', numero_bracelet: 'BR-NOUVELLE' } as any,
        premierDetenteur,
        await createSyncScope(premierDetenteur)
      )
    ).rejects.toThrow("Vous n'avez pas accès à cette fiche");
    expect(prisma.carcasse.create).not.toHaveBeenCalled();
  });

  test('le premier détenteur ne peut pas se déclarer examinateur initial de la fiche', async () => {
    vi.mocked(prisma.fei.findUnique).mockResolvedValueOnce(feiAvecPd);
    vi.mocked(prisma.fei.update).mockResolvedValueOnce(feiAvecPd);
    // examen certifié : ses carcasses sont dans son périmètre
    vi.mocked(prisma.carcasse.count).mockResolvedValue(2);

    await syncFei(
      'FEI-VICTIME',
      { numero: 'FEI-VICTIME', examinateur_initial_user_id: premierDetenteur.id } as any,
      premierDetenteur,
      await createSyncScope(premierDetenteur)
    );

    const updateArgs = vi.mocked(prisma.fei.update).mock.calls[0][0];
    expect(updateArgs.data).not.toHaveProperty('examinateur_initial_user_id');
  });

  test("le premier détenteur ne peut ni s'attribuer l'examen d'une carcasse, ni le signer", async () => {
    vi.mocked(prisma.fei.findUnique).mockResolvedValueOnce(feiAvecPd);
    vi.mocked(prisma.carcasse.findFirst).mockResolvedValueOnce(carcasseTierce);
    vi.mocked(prisma.carcasse.findMany).mockResolvedValue([{ zacharie_carcasse_id: 'ZC-VICTIME' }] as any);
    vi.mocked(prisma.carcasse.update).mockResolvedValueOnce(carcasseTierce);

    await syncCarcasse(
      'FEI-VICTIME',
      'ZC-VICTIME',
      {
        fei_numero: 'FEI-VICTIME',
        examinateur_initial_user_id: premierDetenteur.id,
        examinateur_signed_at: new Date(),
        examinateur_anomalies_carcasse: ['Abcès'],
      } as any,
      premierDetenteur,
      await createSyncScope(premierDetenteur)
    );

    const updateArgs = vi.mocked(prisma.carcasse.update).mock.calls[0][0];
    expect(updateArgs.data).toMatchObject({ examinateur_initial_user_id: proprietaire.id });
    expect(updateArgs.data).not.toHaveProperty('examinateur_signed_at');
    expect(updateArgs.data).not.toHaveProperty('examinateur_anomalies_carcasse');
  });

  test('le premier détenteur ne peut pas supprimer la fiche', async () => {
    vi.mocked(prisma.fei.findUnique).mockResolvedValueOnce(feiAvecPd);

    await expect(
      syncFei(
        'FEI-VICTIME',
        {
          numero: 'FEI-VICTIME',
          examinateur_initial_user_id: premierDetenteur.id,
          deleted_at: new Date(),
        } as any,
        premierDetenteur,
        await createSyncScope(premierDetenteur)
      )
    ).rejects.toThrow('Vous ne pouvez pas supprimer cette fiche');

    expect(prisma.fei.update).not.toHaveBeenCalled();
  });

  test("le créateur d'une fiche en est l'examinateur initial, il ne peut pas l'imputer à un autre", async () => {
    vi.mocked(prisma.fei.findUnique).mockResolvedValueOnce(null);
    vi.mocked(prisma.fei.create).mockResolvedValueOnce(feiTierce);

    await syncFei(
      'FEI-NOUVELLE',
      { numero: 'FEI-NOUVELLE', examinateur_initial_user_id: premierDetenteur.id } as any,
      proprietaire,
      await createSyncScope(proprietaire)
    );

    const createArgs = vi.mocked(prisma.fei.create).mock.calls[0][0];
    expect(createArgs.data.examinateur_initial_user_id).toBe(proprietaire.id);
  });
});

describe('syncCarcasse — écriture sur une carcasse tierce', () => {
  test('une carcasse hors périmètre ne peut pas être modifiée', async () => {
    vi.mocked(prisma.fei.findUnique).mockResolvedValueOnce(feiTierce);
    vi.mocked(prisma.carcasse.findFirst).mockResolvedValueOnce(carcasseTierce);

    await expect(
      syncCarcasse(
        'FEI-VICTIME',
        'ZC-VICTIME',
        { fei_numero: 'FEI-VICTIME', current_owner_entity_id: 'entity-etg-2' } as any,
        attaquant,
        await createSyncScope(attaquant)
      )
    ).rejects.toThrow("Vous n'avez pas accès à cette carcasse");

    expect(prisma.carcasse.update).not.toHaveBeenCalled();
  });

  test('une carcasse dans le périmètre reste modifiable', async () => {
    vi.mocked(prisma.fei.findUnique).mockResolvedValueOnce(feiTierce);
    vi.mocked(prisma.carcasse.findFirst).mockResolvedValueOnce(carcasseTierce);
    vi.mocked(prisma.carcasse.findMany).mockResolvedValue([{ zacharie_carcasse_id: 'ZC-VICTIME' }] as any);
    vi.mocked(prisma.carcasse.update).mockResolvedValueOnce(carcasseTierce);

    await syncCarcasse(
      'FEI-VICTIME',
      'ZC-VICTIME',
      { fei_numero: 'FEI-VICTIME', heure_evisceration: '14:30' } as any,
      attaquant,
      await createSyncScope(attaquant)
    );

    expect(prisma.carcasse.update).toHaveBeenCalled();
  });

  // Le périmètre ne mémorise que les accès accordés : une carcasse créée ou transmise plus tard
  // dans la même requête doit pouvoir y entrer, un refus mis en cache la bloquerait à tort.
  test('un refus antérieur dans la même requête ne fige pas le périmètre', async () => {
    const scope = await createSyncScope(attaquant);
    // Au moment du pré-chargement, la carcasse n'est pas encore dans le périmètre.
    await scope.prefetch(['ZC-VICTIME']);
    expect(await scope.canWriteCarcasse('ZC-VICTIME')).toBe(false);

    // Elle vient de lui être transmise par une écriture antérieure du même lot.
    vi.mocked(prisma.carcasse.findMany).mockResolvedValue([{ zacharie_carcasse_id: 'ZC-VICTIME' }] as any);
    vi.mocked(prisma.fei.findUnique).mockResolvedValueOnce(feiTierce);
    vi.mocked(prisma.carcasse.findFirst).mockResolvedValueOnce(carcasseTierce);
    vi.mocked(prisma.carcasse.update).mockResolvedValueOnce(carcasseTierce);

    await syncCarcasse(
      'FEI-VICTIME',
      'ZC-VICTIME',
      { fei_numero: 'FEI-VICTIME', heure_evisceration: '15:00' } as any,
      attaquant,
      scope
    );

    expect(prisma.carcasse.update).toHaveBeenCalled();
  });

  test('on ne peut pas créer une carcasse sur une fiche à laquelle on ne participe pas', async () => {
    vi.mocked(prisma.fei.findUnique).mockResolvedValueOnce(feiTierce);
    vi.mocked(prisma.carcasse.findFirst).mockResolvedValueOnce(null);

    await expect(
      syncCarcasse(
        'FEI-VICTIME',
        'ZC-NOUVELLE',
        { fei_numero: 'FEI-VICTIME', numero_bracelet: 'BR-NOUVEAU' } as any,
        attaquant,
        await createSyncScope(attaquant)
      )
    ).rejects.toThrow("Vous n'avez pas accès à cette fiche");

    expect(prisma.carcasse.create).not.toHaveBeenCalled();
  });

  test("l'examinateur initial peut créer une carcasse sur sa fiche", async () => {
    vi.mocked(prisma.fei.findUnique).mockResolvedValueOnce(feiTierce);
    vi.mocked(prisma.carcasse.findFirst).mockResolvedValueOnce(null);
    vi.mocked(prisma.carcasse.create).mockResolvedValueOnce(carcasseTierce);
    vi.mocked(prisma.carcasse.update).mockResolvedValueOnce(carcasseTierce);

    await syncCarcasse(
      'FEI-VICTIME',
      'ZC-NOUVELLE',
      { fei_numero: 'FEI-VICTIME', numero_bracelet: 'BR-NOUVEAU' } as any,
      proprietaire,
      await createSyncScope(proprietaire)
    );

    expect(prisma.carcasse.create).toHaveBeenCalled();
  });

  test('la carcasse créée entre immédiatement dans le périmètre de son créateur', async () => {
    vi.mocked(prisma.fei.findUnique).mockResolvedValueOnce(feiTierce);
    vi.mocked(prisma.carcasse.findFirst).mockResolvedValueOnce(null);
    vi.mocked(prisma.carcasse.create).mockResolvedValueOnce(carcasseTierce);
    vi.mocked(prisma.carcasse.update).mockResolvedValueOnce(carcasseTierce);
    // La ligne nue tout juste créée ne matche aucun périmètre : si le scope ne l'accordait pas de
    // lui-même, un update en échec la rendrait définitivement inaccessible à son propre créateur.
    vi.mocked(prisma.carcasse.findMany).mockResolvedValue([]);

    const scope = await createSyncScope(proprietaire);
    await syncCarcasse(
      'FEI-VICTIME',
      'ZC-NOUVELLE',
      { fei_numero: 'FEI-VICTIME', numero_bracelet: 'BR-NOUVEAU' } as any,
      proprietaire,
      scope
    );

    await expect(scope.canWriteCarcasse('ZC-NOUVELLE')).resolves.toBe(true);
  });

  // Les droits par rôle (examen, suppression…) se lisent sur la fiche du corps : envoyer une
  // carcasse de son périmètre avec sa propre fiche ne doit pas en faire l'examinateur.
  test('une carcasse ne peut pas être écrite via une autre fiche que la sienne', async () => {
    vi.mocked(prisma.fei.findUnique).mockResolvedValueOnce({
      ...feiTierce,
      numero: 'FEI-ATTAQUANT',
      examinateur_initial_user_id: attaquant.id,
    });
    vi.mocked(prisma.carcasse.findMany).mockResolvedValue([{ zacharie_carcasse_id: 'ZC-VICTIME' }] as any);

    await expect(
      syncCarcasse(
        'FEI-ATTAQUANT',
        'ZC-VICTIME',
        {
          fei_numero: 'FEI-ATTAQUANT',
          examinateur_initial_user_id: attaquant.id,
          examinateur_anomalies_carcasse: ['Abcès'],
        } as any,
        attaquant,
        await createSyncScope(attaquant),
        { existingCarcasse: carcasseTierce }
      )
    ).rejects.toThrow("Cette carcasse n'appartient pas à cette fiche");

    expect(prisma.carcasse.update).not.toHaveBeenCalled();
  });

  test("la carcasse d'une autre fiche est refusée aussi quand elle n'est trouvée qu'à la création", async () => {
    vi.mocked(prisma.fei.findUnique).mockResolvedValueOnce({
      ...feiTierce,
      numero: 'FEI-ATTAQUANT',
      created_by_user_id: attaquant.id,
      examinateur_initial_user_id: attaquant.id,
    });
    vi.mocked(prisma.carcasse.findFirst).mockResolvedValueOnce(null);
    vi.mocked(prisma.carcasse.create).mockRejectedValueOnce(
      new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
        code: 'P2002',
        clientVersion: 'test',
      })
    );
    vi.mocked(prisma.carcasse.findUnique).mockResolvedValueOnce(carcasseTierce);

    await expect(
      syncCarcasse(
        'FEI-ATTAQUANT',
        'ZC-VICTIME',
        { fei_numero: 'FEI-ATTAQUANT', numero_bracelet: 'BR-VICTIME' } as any,
        attaquant,
        await createSyncScope(attaquant)
      )
    ).rejects.toThrow("Cette carcasse n'appartient pas à cette fiche");

    expect(prisma.carcasse.update).not.toHaveBeenCalled();
  });

  test('la suppression est soumise au même périmètre', async () => {
    vi.mocked(prisma.fei.findUnique).mockResolvedValueOnce(feiTierce);
    vi.mocked(prisma.carcasse.findFirst).mockResolvedValueOnce(carcasseTierce);

    await expect(
      syncCarcasse(
        'FEI-VICTIME',
        'ZC-VICTIME',
        { fei_numero: 'FEI-VICTIME', deleted_at: new Date() } as any,
        attaquant,
        await createSyncScope(attaquant)
      )
    ).rejects.toThrow("Vous n'avez pas accès à cette carcasse");

    expect(prisma.carcasseIntermediaire.updateMany).not.toHaveBeenCalled();
  });
});

describe('syncCarcasseIntermediaire — écriture sur une carcasse tierce', () => {
  // C'était l'escalade la plus directe : créer une ligne d'intermédiaire à son propre nom sur une
  // carcasse tierce la faisait entrer dans le périmètre de lecture ETG/collecteur.
  test("on ne peut pas s'ajouter comme intermédiaire sur une carcasse hors périmètre", async () => {
    vi.mocked(prisma.fei.findUnique).mockResolvedValueOnce(feiTierce);
    vi.mocked(prisma.carcasse.findFirst).mockResolvedValueOnce(carcasseTierce);

    await expect(
      syncCarcasseIntermediaire(
        'FEI-VICTIME',
        'INT-1',
        'ZC-VICTIME',
        {
          fei_numero: 'FEI-VICTIME',
          zacharie_carcasse_id: 'ZC-VICTIME',
          intermediaire_id: 'INT-1',
          intermediaire_entity_id: 'entity-etg-2',
          intermediaire_role: UserRoles.ETG,
        } as any,
        attaquant,
        await createSyncScope(attaquant)
      )
    ).rejects.toThrow("Vous n'avez pas accès à cette carcasse");

    expect(prisma.carcasseIntermediaire.upsert).not.toHaveBeenCalled();
  });

  test('une carcasse qui lui a été transmise reste traitable', async () => {
    vi.mocked(prisma.fei.findUnique).mockResolvedValueOnce(feiTierce);
    vi.mocked(prisma.carcasse.findFirst).mockResolvedValueOnce(carcasseTierce);
    vi.mocked(prisma.carcasse.findMany).mockResolvedValue([{ zacharie_carcasse_id: 'ZC-VICTIME' }] as any);
    vi.mocked(prisma.carcasseIntermediaire.upsert).mockResolvedValueOnce({} as any);

    await syncCarcasseIntermediaire(
      'FEI-VICTIME',
      'INT-1',
      'ZC-VICTIME',
      {
        fei_numero: 'FEI-VICTIME',
        zacharie_carcasse_id: 'ZC-VICTIME',
        intermediaire_id: 'INT-1',
        intermediaire_entity_id: 'entity-etg-2',
        intermediaire_role: UserRoles.ETG,
      } as any,
      attaquant,
      await createSyncScope(attaquant)
    );

    expect(prisma.carcasseIntermediaire.upsert).toHaveBeenCalled();
  });
});

describe('syncCarcasseModifRequest — demande de modification sur une carcasse tierce', () => {
  // Créer une demande sur une carcasse tierce écrivait sur sa ligne (bump d'updated_at) et
  // notifiait son examinateur initial, sans aucun contrôle de périmètre.
  test('un utilisateur hors périmètre ne peut pas créer de demande', async () => {
    vi.mocked(prisma.carcasseModificationRequest.findUnique).mockResolvedValueOnce(null);

    await expect(
      syncCarcasseModifRequest(
        {
          id: 'mod-attaque',
          type: CarcasseModificationRequestType.BRACELET_RENAME,
          zacharie_carcasse_id: 'ZC-VICTIME',
          fei_numero: 'FEI-VICTIME',
          requested_by_user_id: attaquant.id,
          requested_by_entity_id: 'entity-etg-2',
          numero_bracelet_before: 'BR-VICTIME',
          numero_bracelet_after: 'BR-HACKED',
        } as any,
        attaquant,
        await createSyncScope(attaquant)
      )
    ).rejects.toThrow("Vous n'avez pas accès à cette carcasse");

    expect(prisma.carcasseModificationRequest.create).not.toHaveBeenCalled();
    expect(prisma.carcasse.update).not.toHaveBeenCalled();
  });

  test('un utilisateur hors périmètre ne peut pas non plus modifier une demande existante', async () => {
    vi.mocked(prisma.carcasseModificationRequest.findUnique).mockResolvedValueOnce({
      id: 'mod-1',
      type: CarcasseModificationRequestType.BRACELET_RENAME,
      status: CarcasseModificationRequestStatus.PENDING,
      zacharie_carcasse_id: 'ZC-VICTIME',
      requested_by_user_id: proprietaire.id,
      deleted_at: null,
    } as any);

    await expect(
      syncCarcasseModifRequest(
        { id: 'mod-1', zacharie_carcasse_id: 'ZC-VICTIME', comment_intermediaire: 'hacked' } as any,
        attaquant,
        await createSyncScope(attaquant)
      )
    ).rejects.toThrow("Vous n'avez pas accès à cette carcasse");

    expect(prisma.carcasseModificationRequest.update).not.toHaveBeenCalled();
  });

  test('une carcasse qui lui a été transmise reste éligible à une demande', async () => {
    vi.mocked(prisma.carcasseModificationRequest.findUnique).mockResolvedValueOnce(null);
    vi.mocked(prisma.carcasse.findMany).mockResolvedValue([{ zacharie_carcasse_id: 'ZC-VICTIME' }] as any);
    vi.mocked(prisma.carcasse.findUnique).mockResolvedValueOnce({
      fei_numero: 'FEI-VICTIME',
      current_owner_entity_id: 'entity-etg-2',
    } as any);
    vi.mocked(prisma.carcasseModificationRequest.create).mockResolvedValueOnce({
      id: 'mod-ok',
      zacharie_carcasse_id: 'ZC-VICTIME',
    } as any);
    vi.mocked(prisma.carcasse.update).mockResolvedValueOnce({} as any);

    const result = await syncCarcasseModifRequest(
      {
        id: 'mod-ok',
        type: CarcasseModificationRequestType.BRACELET_RENAME,
        zacharie_carcasse_id: 'ZC-VICTIME',
        fei_numero: 'FEI-VICTIME',
        requested_by_user_id: attaquant.id,
        requested_by_entity_id: 'entity-etg-2',
        numero_bracelet_before: 'BR-VICTIME',
        numero_bracelet_after: 'BR-CORRIGE',
      } as any,
      attaquant,
      await createSyncScope(attaquant)
    );

    expect(result.isNew).toBe(true);
    expect(prisma.carcasseModificationRequest.create).toHaveBeenCalled();
  });

  // Un ancien intermédiaire garde la carcasse dans son périmètre (lecture de l'historique), mais
  // elle est passée chez un autre détenteur : il ne peut plus en changer le numéro.
  test('un ancien intermédiaire ne peut pas renommer une carcasse transmise à un autre', async () => {
    vi.mocked(prisma.carcasseModificationRequest.findUnique).mockResolvedValueOnce(null);
    vi.mocked(prisma.carcasse.findMany).mockResolvedValue([{ zacharie_carcasse_id: 'ZC-VICTIME' }] as any);
    vi.mocked(prisma.carcasse.findUnique).mockResolvedValueOnce({
      fei_numero: 'FEI-VICTIME',
      numero_bracelet: 'BR-VICTIME',
      current_owner_entity_id: 'entity-etg-1',
      next_owner_entity_id: null,
    } as any);

    await expect(
      syncCarcasseModifRequest(
        {
          id: 'mod-ancien',
          type: CarcasseModificationRequestType.BRACELET_RENAME,
          zacharie_carcasse_id: 'ZC-VICTIME',
          fei_numero: 'FEI-VICTIME',
          requested_by_user_id: attaquant.id,
          requested_by_entity_id: 'entity-etg-2',
          numero_bracelet_before: 'BR-VICTIME',
          numero_bracelet_after: 'BR-HACKED',
        } as any,
        attaquant,
        await createSyncScope(attaquant)
      )
    ).rejects.toThrow('Seul le détenteur actuel de la carcasse peut corriger son numéro');

    expect(prisma.carcasseModificationRequest.create).not.toHaveBeenCalled();
    expect(prisma.carcasse.update).not.toHaveBeenCalled();
  });
});

describe('SyncScope.outOfScope — carcasses sorties du périmètre par une écriture du lot', () => {
  // Un renvoi à l'expéditeur vide next_owner_* : la carcasse, accordée en début de requête, n'est
  // plus dans le périmètre une fois écrite. Le cache des accès accordés ne doit pas le masquer.
  test('relit la base sans tenir compte des accès accordés plus tôt dans la requête', async () => {
    const scope = await createSyncScope(attaquant);
    vi.mocked(prisma.carcasse.findMany).mockResolvedValueOnce([{ zacharie_carcasse_id: 'ZC-1' }] as any);
    await scope.prefetch(['ZC-1', 'ZC-2']);
    expect(await scope.canWriteCarcasse('ZC-1')).toBe(true);

    vi.mocked(prisma.carcasse.findMany).mockResolvedValueOnce([{ zacharie_carcasse_id: 'ZC-2' }] as any);
    expect(await scope.outOfScope(['ZC-1', 'ZC-2'])).toEqual(['ZC-1']);
  });

  test('sans identifiant, aucune requête', async () => {
    const scope = await createSyncScope(attaquant);
    vi.mocked(prisma.carcasse.findMany).mockClear();
    expect(await scope.outOfScope([])).toEqual([]);
    expect(prisma.carcasse.findMany).not.toHaveBeenCalled();
  });
});
