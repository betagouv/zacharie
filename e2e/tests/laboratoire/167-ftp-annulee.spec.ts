import dayjs from 'dayjs';
import { test, expect } from '../../utils/test';
import { resetDb } from '../../scripts/reset-db';
import { connectWith } from '../../utils/connect-with';
import { logoutAndConnect } from '../../utils/logout-and-connect';

// Scenario 167 — Le SVI annule une FTP envoyée au laboratoire. Le laboratoire garde la fiche (date,
// motif, pools) mais n'a plus rien à analyser : ni saisie de résultat, ni pool dans son registre
// (les pools libérés peuvent repartir vers un autre laboratoire).
// Seed LABORATOIRE_FTP_ENVOYEE : svi@example.fr (SVI 1) a envoyé la FTP F-26-SVI01-0001 à
// laboratoire@example.fr (Laboratoire 1, LVD), pas encore réceptionnée, avec les pools P-26-SVI01-0001
// et P-26-SVI01-0002.

test.setTimeout(120_000);
test.use({ launchOptions: { slowMo: 100 } });

test.beforeEach(async () => {
  await resetDb('LABORATOIRE_FTP_ENVOYEE');
});

test('Le laboratoire voit la fiche annulée par le SVI, sans pool à analyser', async ({ page }) => {
  const motif = 'Colis envoyé au mauvais laboratoire';

  // Le SVI annule la fiche avant sa réception
  await connectWith(page, 'svi@example.fr');
  await expect(page).toHaveURL(/\/app\/svi/);
  await page.goto('/app/svi/trichine/ftp/F-26-SVI01-0001');
  const annuler = page.getByRole('button', { name: 'Annuler la fiche' });
  await expect(annuler).toBeVisible({ timeout: 10000 });
  await annuler.scrollIntoViewIfNeeded();
  await annuler.click();
  await page.getByLabel("Raison de l'annulation (obligatoire)").fill(motif);
  await page.getByRole('button', { name: "Confirmer l'annulation" }).click();
  await expect(page.getByText('Fiche F-26-SVI01-0001 annulée, le laboratoire a été prévenu')).toBeVisible({
    timeout: 10000,
  });

  // Le laboratoire ouvre la fiche annulée
  await logoutAndConnect(page, 'laboratoire@example.fr');
  await expect(page).toHaveURL(/\/app\/laboratoire/);
  await page.goto('/app/laboratoire/ftp/F-26-SVI01-0001');
  await expect(page.getByRole('heading', { level: 1, name: 'F-26-SVI01-0001' })).toBeVisible({
    timeout: 10000,
  });
  const annulation = page
    .locator('section')
    .filter({ has: page.getByRole('heading', { name: 'Transmission annulée par l’émetteur' }) });
  await expect(annulation).toBeVisible();
  await expect(
    annulation.getByText('Si le colis vous parvient malgré tout, ne l’analysez pas.')
  ).toBeVisible();
  const ligne = (label: string) => annulation.locator('dl > div').filter({ hasText: label }).locator('dd');
  await expect(ligne('Annulée le')).toHaveText(dayjs().format('DD/MM/YYYY'));
  await expect(ligne('Motif')).toHaveText(motif);
  await expect(ligne('Pools')).toHaveText('P-26-SVI01-0001, P-26-SVI01-0002');
  await expect(page.getByRole('button', { name: 'Saisir le résultat' })).toHaveCount(0);
  await expect(page.getByText(/résultats? à saisir/)).toHaveCount(0);

  // Les pools libérés ne sont plus dans le registre du laboratoire
  await page.goto('/app/laboratoire/pools');
  await expect(page.getByText('Aucun pool reçu')).toBeVisible({ timeout: 10000 });
  await expect(page.getByRole('row').filter({ hasText: 'P-26-SVI01-0001' })).toHaveCount(0);
  await expect(page.getByRole('row').filter({ hasText: 'P-26-SVI01-0002' })).toHaveCount(0);
});
