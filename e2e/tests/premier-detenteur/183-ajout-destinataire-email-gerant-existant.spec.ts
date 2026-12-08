import { test, expect } from '../../utils/test';
import { resetDb } from '../../scripts/reset-db';
import { connectWith } from '../../utils/connect-with';
import { logoutAndConnect } from '../../utils/logout-and-connect';
import { openVenteDon, venteDonModal, creerDestinataire } from '../../utils/vente-don';

test.use({
  viewport: { width: 350, height: 667 },
  hasTouch: true,
  isMobile: true,
  launchOptions: { slowMo: 100 },
});

const feiId = 'ZACH-20250707-QZ6E0-155242';

test.beforeEach(async ({ page }) => {
  await resetDb('PREMIER_DETENTEUR');
  // Le champ « Raison Sociale » interroge l'annuaire des entreprises (API externe) : on le neutralise
  // pour que le test ne dépende pas du réseau ni des résultats réels.
  await page.route('https://recherche-entreprises.api.gouv.fr/**', (route) =>
    route.fulfill({ json: { results: [] } })
  );
});

// Le gérant de « Commerce de Détail 1 » a déjà un compte. Un chasseur enregistre un autre
// établissement avec son adresse email : le chasseur n'est pas bloqué et n'apprend pas que le gérant
// est déjà inscrit. L'API e2e n'a pas de clé Albert : Albert ne reconnaît donc aucun établissement
// du gérant, et le nouvel établissement est créé dans son compte (les réponses d'Albert sont
// couvertes par les tests vitest).
test('Un destinataire enregistré avec l’email du gérant d’un commerce déjà inscrit est accepté', async ({
  page,
}) => {
  await connectWith(page, 'premier-detenteur@example.fr');
  await page.getByRole('link', { name: feiId }).click();
  await openVenteDon(page);
  await creerDestinataire(page, 'Boucherie Sanzot');

  const modal = venteDonModal(page);
  const qualite = modal.locator('#partenaire-nouveau-qualite_du_destinataire');
  await qualite.scrollIntoViewIfNeeded();
  await qualite.fill('Boucherie');

  const champs: Array<[string, string]> = [
    ['#partenaire-nouveau-email', 'commerce-de-detail@example.fr'],
    ['#partenaire-nouveau-nom_de_famille', 'Sanzot'],
    ['#partenaire-nouveau-prenom', 'Séraphin'],
    ['#partenaire-nouveau-address_ligne_1', '12 rue Haute'],
    ['#partenaire-nouveau-code_postal', '75015'],
  ];
  for (const [selector, value] of champs) {
    const input = modal.locator(selector);
    await input.scrollIntoViewIfNeeded();
    await input.fill(value);
  }
  const villeSuggestion = modal.getByRole('button', { name: /75015 PARIS/i }).first();
  await villeSuggestion.scrollIntoViewIfNeeded();
  await villeSuggestion.click();

  const creation = page.waitForResponse(
    (response) => response.request().method() === 'POST' && response.url().includes('/entite/partenaire')
  );
  const submit = modal
    .locator('#partenaire_data_form')
    .getByRole('button', { name: 'Enregistrer', exact: true });
  await submit.scrollIntoViewIfNeeded();
  await submit.click();
  expect((await creation).status()).toBe(200);

  // pas d'erreur « adresse email déjà associée » : le destinataire est sélectionné comme pour une création
  await expect(modal.getByText('Ajouter un destinataire')).toBeHidden({ timeout: 15000 });
  await expect(modal.getByPlaceholder('Tapez le nom du destinataire')).toHaveValue(/^Boucherie Sanzot/, {
    timeout: 10000,
  });
  await expect(page.getByText(/déjà associée à un compte Zacharie/)).toHaveCount(0);

  // le gérant retrouve le nouvel établissement dans son compte, à côté du premier
  await page.keyboard.press('Escape');
  await expect(modal).toBeHidden({ timeout: 10000 });
  await logoutAndConnect(page, 'commerce-de-detail@example.fr');
  await page.goto('http://localhost:3290/app/circuit-court/entreprise/informations');
  await expect(page.getByText(/Commerce de Détail 1/i).first()).toBeVisible({ timeout: 10000 });
  await expect(page.getByText(/Boucherie Sanzot/i).first()).toBeVisible({ timeout: 10000 });
});
