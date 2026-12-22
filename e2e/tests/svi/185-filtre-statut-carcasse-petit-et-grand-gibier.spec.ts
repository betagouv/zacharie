import { test, expect } from '../../utils/test';
import { resetDb } from '../../scripts/reset-db';
import { connectWith } from '../../utils/connect-with';

test.use({ launchOptions: { slowMo: 100 } });

test.beforeEach(async () => {
  // fiche clôturée : 3 daims et 1 lot de 10 pigeons (petit gibier), tous acceptés
  await resetDb('SVI_CLOSED');
});

test('185 - Le filtre « Statut carcasse » a une seule option « Accepté(e) » pour le petit et le grand gibier', async ({
  page,
}) => {
  await connectWith(page, 'svi@example.fr');
  await expect(page).toHaveURL(/\/app\/svi/);
  await page.getByRole('link', { name: 'Carcasses', exact: true }).click();
  await expect(page).toHaveURL(/\/app\/svi\/carcasses/);
  await expect(page.getByText('4 carcasses', { exact: true }).filter({ visible: true })).toBeVisible({
    timeout: 10000,
  });

  await page.getByRole('button', { name: 'Statut carcasse' }).click();
  const accepte = page.getByRole('checkbox', { name: 'Accepté(e)', exact: true });
  await expect(accepte).toBeVisible();
  await expect(page.getByRole('checkbox', { name: 'Acceptée', exact: true })).toHaveCount(0);
  await expect(page.getByRole('checkbox', { name: 'Accepté', exact: true })).toHaveCount(0);

  // le filtre retient le lot de petit gibier comme les carcasses de grand gibier
  await accepte.check();
  await expect(page.getByText('4 carcasses', { exact: true }).filter({ visible: true })).toBeVisible();
  await expect(page.getByText('MM-001-003').filter({ visible: true }).first()).toBeVisible();
});
