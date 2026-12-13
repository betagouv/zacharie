import { test, expect } from '../../utils/test';
import { resetDb } from '../../scripts/reset-db';
import { connectWith } from '../../utils/connect-with';

// Scenario 185 — Pages de détail trichine côté SVI : la référence interne du service passe avant celle
// de Zacharie, en titre et dans la chaîne de traçabilité, y compris pour les objets liés.
// Seed SVI_TRICHINE_ALIAS : la FTP F-26-SVI01-0001 du SVI 1 est reçue par le laboratoire. Le SVI 1 a
// posé ses références : SVI-FTP-1 (FTP), SVI-POOL-2 (pool P-26-SVI01-0002), SVI-ECH-3 (échantillon
// E-26-SVI01-0003, seul échantillon de ce pool). Le pool P-26-SVI01-0001 n'a pas de référence interne.

test.setTimeout(120_000);
test.use({ launchOptions: { slowMo: 100 } });

test.beforeEach(async () => {
  await resetDb('SVI_TRICHINE_ALIAS');
});

test('Le SVI retrouve ses échantillons, pools et FTP sous sa propre référence', async ({ page }) => {
  await connectWith(page, 'svi@example.fr');
  await expect(page).toHaveURL(/\/app\/svi/);

  // Échantillon : sa référence en titre, celles du pool et de la FTP dans la chaîne
  await page.goto('/app/svi/trichine/echantillons/E-26-SVI01-0003');
  await expect(page.getByRole('heading', { level: 1, name: 'SVI-ECH-3' })).toBeVisible({ timeout: 10000 });
  await expect(page.getByText('Échantillon · Réf. Zacharie E-26-SVI01-0003')).toBeVisible();
  const chaineEchantillon = page.getByRole('navigation', { name: 'Chaîne de traçabilité' });
  await expect(chaineEchantillon.getByRole('link', { name: /SVI-FTP-1/ })).toBeVisible();

  // Pool : la chaîne mène au pool par sa référence Zacharie, la page l'affiche sous celle du SVI
  await chaineEchantillon.getByRole('link', { name: /SVI-POOL-2/ }).click();
  await expect(page).toHaveURL(/\/app\/svi\/trichine\/pools\/P-26-SVI01-0002$/);
  await expect(page.getByRole('heading', { level: 1, name: 'SVI-POOL-2' })).toBeVisible({ timeout: 10000 });
  await expect(page.getByText("Pool d'analyse · Réf. Zacharie P-26-SVI01-0002")).toBeVisible();
  const chainePool = page.getByRole('navigation', { name: 'Chaîne de traçabilité' });
  await expect(chainePool.getByRole('link', { name: /SVI-ECH-3/ })).toBeVisible();

  // FTP
  await chainePool.getByRole('link', { name: /SVI-FTP-1/ }).click();
  await expect(page).toHaveURL(/\/app\/svi\/trichine\/ftp\/F-26-SVI01-0001$/);
  await expect(page.getByRole('heading', { level: 1, name: 'SVI-FTP-1' })).toBeVisible({ timeout: 10000 });
  await expect(
    page.getByText('Fiche de transmission des prélèvements · Réf. Zacharie F-26-SVI01-0001')
  ).toBeVisible();

  // Sans référence interne, la référence Zacharie reste le titre
  await page.goto('/app/svi/trichine/pools/P-26-SVI01-0001');
  await expect(page.getByRole('heading', { level: 1, name: 'P-26-SVI01-0001' })).toBeVisible({
    timeout: 10000,
  });
  await expect(page.getByText(/Réf\. Zacharie/)).toHaveCount(0);
});
