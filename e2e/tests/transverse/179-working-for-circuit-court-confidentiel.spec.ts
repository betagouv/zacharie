import { test, expect } from '../../utils/test';
import { resetDb } from '../../scripts/reset-db';
import { connectWith } from '../../utils/connect-with';

const API_URL = 'http://localhost:3291';
const COMMERCE_DE_DETAIL_1_ID = 'b5d31c7f-5e5a-4c2c-9e37-1e6b2d8c4f10';
const PARTICULIER_NOM = 'Particulier Confidentiel';

test.use({ launchOptions: { slowMo: 100 } });

test.describe('un chasseur', () => {
  test.use({ viewport: { width: 350, height: 667 }, isMobile: true, hasTouch: true });

  test.beforeEach(async () => {
    await resetDb('PREMIER_DETENTEUR');
  });

  test("ne lit ni les particuliers ni les commerces du circuit court dans l'annuaire des entités", async ({
    page,
  }) => {
    await connectWith(page, 'premier-detenteur@example.fr');
    await expect(page).toHaveURL(/\/app\//);

    // le chasseur enregistre un particulier comme destinataire : il devient « son » partenaire
    const created = await page.evaluate(
      async ({ api, nom }) => {
        const res = await fetch(`${api}/entite/partenaire`, {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            particulier: true,
            raison_sociale: nom,
            prenom: 'Particulier',
            nom_de_famille: 'Confidentiel',
            email: 'particulier-confidentiel@example.fr',
            address_ligne_1: '1 rue du particulier',
            address_ligne_2: '',
            code_postal: '03000',
            ville: 'Moulins',
          }),
        });
        return { status: res.status, body: await res.json() };
      },
      { api: API_URL, nom: PARTICULIER_NOM }
    );
    expect(created.status).toBe(200);
    const particulierId = created.body.data.entity.id as string;

    const workingFor = await page.evaluate(
      (api) => fetch(`${api}/entite/working-for`, { credentials: 'include' }).then((r) => r.json()),
      API_URL
    );
    const all = workingFor.data.allEntitiesByTypeAndId;
    expect(all.CONSOMMATEUR_FINAL).toEqual({});
    expect(all.COMMERCE_DE_DETAIL).toEqual({});
    expect(all.CANTINE_OU_RESTAURATION_COLLECTIVE).toEqual({});
    expect(all.ASSOCIATION_CARITATIVE).toEqual({});
    expect(all.REPAS_DE_CHASSE_OU_ASSOCIATIF).toEqual({});
    expect(all.CIRCUIT_COURT).toEqual({});
    expect(JSON.stringify(workingFor)).not.toContain(PARTICULIER_NOM);

    // les entités listées n'exposent que ce qu'affichent les listes : nom, code postal, ville
    const listed = Object.values(all).flatMap((byId) => Object.values(byId as Record<string, object>));
    expect(listed.length).toBeGreaterThan(0);
    for (const entity of listed) {
      expect(Object.keys(entity).sort()).toEqual(
        ['EntityRelationsWithUsers', 'code_postal', 'id', 'nom_d_usage', 'type', 'ville'].sort()
      );
    }

    // le particulier reste visible pour le chasseur qui l'a enregistré, dans ses partenaires
    const partenaires = await page.evaluate(
      (api) => fetch(`${api}/entite/partenaires`, { credentials: 'include' }).then((r) => r.json()),
      API_URL
    );
    expect(partenaires.data.userEntitiesById[particulierId]?.raison_sociale).toBe(PARTICULIER_NOM);
  });
});

test.describe('un commerce de détail activé', () => {
  test.beforeEach(async () => {
    await resetDb('COMMERCE_DE_DETAIL');
  });

  test('retrouve les commerces de détail, mais aucun autre type du circuit court', async ({ page }) => {
    await connectWith(page, 'commerce-de-detail@example.fr');
    await expect(page).toHaveURL(/\/app\//);

    const workingFor = await page.evaluate(
      (api) => fetch(`${api}/entite/working-for`, { credentials: 'include' }).then((r) => r.json()),
      API_URL
    );
    const all = workingFor.data.allEntitiesByTypeAndId;
    expect(all.COMMERCE_DE_DETAIL[COMMERCE_DE_DETAIL_1_ID]).toBeDefined();
    expect(all.CONSOMMATEUR_FINAL).toEqual({});
    expect(all.CIRCUIT_COURT).toEqual({});
  });
});
