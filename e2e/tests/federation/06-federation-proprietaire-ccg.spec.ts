import { test, expect } from '../../utils/test';
import { resetDb } from '../../scripts/reset-db';
import { connectWith } from '../../utils/connect-with';

// seed FEDERATION_CCG : fnc@ (rôle FEDERATION) et fdc@ (chasseur) sont propriétaires du « CCG Chasseurs »
// FEI_COLLECTEE : sortie de la chambre froide par l'ETG 1 ; FEI_EN_COURS : encore dans la chambre froide
const FEI_COLLECTEE = 'ZACH-20250707-QZ6E0-245242';
const FEI_EN_COURS = 'ZACH-20250707-QZ6E0-245243';

test.beforeEach(async () => {
  await resetDb('FEDERATION_CCG');
});

test('Fédération propriétaire de CCG — voit les fiches de son CCG dans « Chambres froides », sans leur devenir', async ({
  page,
}) => {
  await connectWith(page, 'fnc@example.fr');
  await expect(page).toHaveURL(/\/app\/federation/);
  await expect(page.getByRole('link', { name: 'Mes fiches' })).toHaveCount(0);

  await page.getByRole('link', { name: 'Chambres froides' }).first().click();
  await expect(page).toHaveURL(/\/app\/federation\/chambres-froides$/);
  const ficheCollectee = page.locator(`a[href="/app/federation/chambres-froides/${FEI_COLLECTEE}"]`);
  const ficheEnCours = page.locator(`a[href="/app/federation/chambres-froides/${FEI_EN_COURS}"]`);
  await expect(ficheCollectee).toBeVisible({ timeout: 15000 });
  await expect(ficheCollectee).toContainText('Collectées');
  await expect(ficheCollectee).toContainText('Pierre Petit');
  await expect(ficheCollectee).toContainText('CCG Chasseurs');
  await expect(ficheEnCours).toContainText('En cours');

  await ficheCollectee.click();
  await expect(page).toHaveURL(new RegExp(`/app/federation/chambres-froides/${FEI_COLLECTEE}`));
  await expect(page.getByRole('heading', { name: `Fiche ${FEI_COLLECTEE}` })).toBeVisible();
  await expect(page.getByText('Daim – MM-001-001')).toBeVisible();
  await expect(page.getByText('Abcès - Système respiratoire (trachée, poumons)')).toBeVisible();
  await expect(page.getByText('Chambre froide : CCG Chasseurs')).toHaveCount(4);
  await expect(page.getByText('Déposée par : Pierre Petit')).toHaveCount(4);
  await expect(page.getByText(/Sortie par : ETG 1/)).toHaveCount(4);
  await expect(page.getByText('Collectée', { exact: true })).toHaveCount(4);

  await expect(page.getByText(/saisie/i)).toHaveCount(0);
  await expect(page.getByText(/Tuberculose/)).toHaveCount(0);
  await expect(page.getByText(/Carcasse avariée/)).toHaveCount(0);
  await expect(page.getByText(/refus/i)).toHaveCount(0);

  await page.getByRole('link', { name: 'Retour aux chambres froides' }).click();
  await expect(page).toHaveURL(/\/app\/federation\/chambres-froides$/);
});

test('Fédération propriétaire de CCG — fiche encore dans la chambre froide « En cours »', async ({
  page,
}) => {
  await connectWith(page, 'fnc@example.fr');
  await page.getByRole('link', { name: 'Chambres froides' }).first().click();
  const ficheEnCours = page.locator(`a[href="/app/federation/chambres-froides/${FEI_EN_COURS}"]`);
  await expect(ficheEnCours).toBeVisible({ timeout: 15000 });

  const filtres = page.locator('aside');
  await filtres.getByText('Collectées', { exact: true }).click();
  await expect(ficheEnCours).toHaveCount(0);
  await expect(page.locator(`a[href="/app/federation/chambres-froides/${FEI_COLLECTEE}"]`)).toBeVisible();
  await filtres.getByText('Collectées', { exact: true }).click();
  await filtres.getByText('En cours', { exact: true }).click();
  await expect(ficheEnCours).toBeVisible();
  await expect(page.locator(`a[href="/app/federation/chambres-froides/${FEI_COLLECTEE}"]`)).toHaveCount(0);

  await ficheEnCours.click();
  await expect(page.getByText('Sortie : pas encore sortie de la chambre froide')).toHaveCount(4);
  await expect(page.getByText(/Sortie par/)).toHaveCount(0);
});

test('Chasseur propriétaire de CCG — les fiches de son CCG sont dans « Chambres froides », pas dans « Fiches »', async ({
  page,
}) => {
  await connectWith(page, 'fdc@example.fr');
  await expect(page).toHaveURL(/\/app\/chasseur/);
  await page.goto('http://localhost:3290/app/chasseur');
  await expect(page.getByText('Pas encore de fiches cette saison')).toBeVisible({ timeout: 15000 });
  await expect(page.locator(`a[href*="${FEI_COLLECTEE}"]`)).toHaveCount(0);
  await expect(page.locator(`a[href*="${FEI_EN_COURS}"]`)).toHaveCount(0);

  await page.getByRole('link', { name: 'Chambres froides' }).first().click();
  await expect(page).toHaveURL(/\/app\/chasseur\/chambres-froides$/);
  const ficheCollectee = page.locator(`a[href="/app/chasseur/chambres-froides/${FEI_COLLECTEE}"]`);
  await expect(ficheCollectee).toContainText('Collectées', { timeout: 15000 });
  await expect(page.locator(`a[href="/app/chasseur/chambres-froides/${FEI_EN_COURS}"]`)).toContainText(
    'En cours'
  );
  await ficheCollectee.click();
  await expect(page).toHaveURL(new RegExp(`/app/chasseur/chambres-froides/${FEI_COLLECTEE}`));
  await expect(page.getByText(/Sortie par : ETG 1/)).toHaveCount(4);
  await expect(page.getByText(/saisie/i)).toHaveCount(0);
  await expect(page.getByText(/refus/i)).toHaveCount(0);

  await page.getByRole('link', { name: 'Retour aux chambres froides' }).click();
  await expect(page).toHaveURL(/\/app\/chasseur\/chambres-froides$/);
});
