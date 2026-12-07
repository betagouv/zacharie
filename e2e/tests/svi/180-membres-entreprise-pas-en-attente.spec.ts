import { test, expect } from '../../utils/test';
import { resetDb } from '../../scripts/reset-db';
import { connectWith } from '../../utils/connect-with';

test.use({ launchOptions: { slowMo: 100 } });

test.beforeEach(async () => {
  await resetDb('SVI');
});

// Un membre (non admin) de SVI 1 voit ses collègues activés sans « En attente de validation »
test('180 - Un membre voit ses collègues activés sans « En attente de validation »', async ({ page }) => {
  await connectWith(page, 'svi-1-bis@example.fr');
  await expect(page).toHaveURL(/\/app\/svi/);

  await page.goto('http://localhost:3290/app/svi/entreprise/utilisateurs');
  await expect(page).toHaveURL(/\/app\/svi\/entreprise\/utilisateurs/);

  // svi@example.fr : admin de SVI 1, compte activé
  const adminRow = page.locator('div.bg-contrast-grey', { hasText: 'svi@example.fr' });
  await expect(adminRow).toBeVisible({ timeout: 10000 });
  await expect(adminRow).not.toContainText('En attente de validation');
});
