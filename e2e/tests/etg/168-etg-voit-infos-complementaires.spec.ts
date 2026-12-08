import { test, expect } from '../../utils/test';
import { resetDb } from '../../scripts/reset-db';
import { connectWith } from '../../utils/connect-with';

test.beforeEach(async () => {
  await resetDb('ETG');
});

test.use({ launchOptions: { slowMo: 100 } });

// Scenario 168 — l'ETG voit les infos complémentaires saisies par l'examinateur (seed : MM-001-004)
test("L'ETG voit les infos complémentaires de la carcasse", async ({ page }) => {
  const feiId = 'ZACH-20250707-QZ6E0-165242';
  await connectWith(page, 'etg-1@example.fr');
  await page.getByRole('link', { name: feiId }).click();
  await expect(page).toHaveURL(new RegExp(`/app/etg/fei/${feiId}`));

  // Avant la prise en charge : fiche détaillée de la carcasse
  const carcasseButton = page.getByRole('button', { name: 'Daim N° MM-001-004 Mise à' });
  await carcasseButton.scrollIntoViewIfNeeded();
  await carcasseButton.click();
  const details = page.getByRole('dialog', { name: /Daim - N° MM-001-004/ });
  await expect(details.getByRole('heading', { name: 'Informations complémentaires' })).toBeVisible();
  await expect(details.getByText(/Heure de tir\s*:\s*08:15/)).toBeVisible();
  await expect(details.getByText(/Sexe\s*:\s*femelle/)).toBeVisible();
  await expect(details.getByText(/Poids\s*:\s*52,5\s*kg/)).toBeVisible();
  await details.getByTitle('Fermer').click();

  // Après la prise en charge : écran de décision de l'ETG sur la carcasse
  await page.getByRole('button', { name: 'Prendre en charge' }).click();
  await expect(page.getByText("Prise en charge par l'atelier")).toBeVisible();
  await new Promise((resolve) => setTimeout(resolve, 500)); // react-dsfr modal re-render settle
  await carcasseButton.scrollIntoViewIfNeeded();
  await carcasseButton.click();
  const decision = page.getByRole('dialog', { name: /Daim - N° MM-001-004/ });
  await expect(decision.getByText('Infos complémentaires:')).toBeVisible();
  await expect(decision.getByText(/Heure de tir\s*:\s*08:15/)).toBeVisible();
  await expect(decision.getByText(/Sexe\s*:\s*femelle/)).toBeVisible();
  await expect(decision.getByText(/Poids\s*:\s*52,5\s*kg/)).toBeVisible();
});
