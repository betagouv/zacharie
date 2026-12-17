import { test, expect } from '../../utils/test';
import type { Page } from '@playwright/test';
import { resetDb } from '../../scripts/reset-db';
import { connectWith } from '../../utils/connect-with';

// Scenario 187 — Tant qu'un compte chasseur n'est pas activé, ses fiches ne sont visibles que par lui,
// et il ne voit pas les fiches de ses associations, même s'il en est administrateur. Et un premier
// détenteur choisi ne voit la fiche qu'une fois l'examen certifié.

test.use({
  viewport: { width: 350, height: 667 },
  hasTouch: true,
  isMobile: true,
  launchOptions: { slowMo: 100 },
});

// Seed ASSOCIATION_COMPTE_NON_ACTIVE : examinateur-en-attente-validation@ (compte non activé) est admin
// de « Association de chasseurs », avec premier-detenteur@. L'association a une fiche d'un autre membre
// (FEI_ASSOCIATION), et le compte non activé a désigné l'association sur sa propre fiche, examen
// certifié (FEI_NON_ACTIVE).
const FEI_ASSOCIATION = 'ZACH-20250707-ASSO1-165245';
const FEI_NON_ACTIVE = 'ZACH-20250708-NONAC-165246';
// examinateur@ (activé) a choisi premier-detenteur@ comme premier détenteur, sans certifier l'examen
const FEI_NON_CERTIFIEE = 'ZACH-20250709-QZ6E0-165247';

test.beforeAll(async () => {
  await resetDb('ASSOCIATION_COMPTE_NON_ACTIVE');
});

// pull GET /carcasse : une absence n'est vérifiée qu'une fois le pull revenu, sinon elle passe à vide
function waitForCarcassesPull(page: Page) {
  return page.waitForResponse((res) => new URL(res.url()).pathname === '/carcasse' && res.ok(), {
    timeout: 15000,
  });
}

test("Compte non activé, admin d'une association : il voit sa fiche, pas celles de l'association", async ({
  page,
}) => {
  const pull = waitForCarcassesPull(page);
  await connectWith(page, 'examinateur-en-attente-validation@example.fr');
  await expect(page).toHaveURL(/\/app\/chasseur/, { timeout: 15000 });
  await pull;

  await expect(page.getByRole('link', { name: FEI_NON_ACTIVE })).toBeVisible({ timeout: 15000 });
  await expect(page.getByRole('link', { name: FEI_ASSOCIATION })).toHaveCount(0);
});

test("Membre de l'association : il ne voit pas la fiche du compte non activé", async ({ page }) => {
  const pull = waitForCarcassesPull(page);
  await connectWith(page, 'premier-detenteur@example.fr');
  await expect(page).toHaveURL(/\/app\/chasseur/, { timeout: 15000 });
  await pull;

  await expect(page.getByRole('link', { name: FEI_ASSOCIATION })).toBeVisible({ timeout: 15000 });
  await expect(page.getByRole('link', { name: FEI_NON_ACTIVE })).toHaveCount(0);
});

test("Premier détenteur choisi : il ne voit pas la fiche tant que l'examen n'est pas certifié", async ({
  page,
}) => {
  const pull = waitForCarcassesPull(page);
  await connectWith(page, 'premier-detenteur@example.fr');
  await expect(page).toHaveURL(/\/app\/chasseur/, { timeout: 15000 });
  await pull;

  await expect(page.getByRole('link', { name: FEI_ASSOCIATION })).toBeVisible({ timeout: 15000 });
  await expect(page.getByRole('link', { name: FEI_NON_CERTIFIEE })).toHaveCount(0);
});

test('Examinateur : il voit sa fiche pas encore certifiée', async ({ page }) => {
  const pull = waitForCarcassesPull(page);
  await connectWith(page, 'examinateur@example.fr');
  await expect(page).toHaveURL(/\/app\/chasseur/, { timeout: 15000 });
  await pull;

  await expect(page.getByRole('link', { name: FEI_NON_CERTIFIEE })).toBeVisible({ timeout: 15000 });
});
