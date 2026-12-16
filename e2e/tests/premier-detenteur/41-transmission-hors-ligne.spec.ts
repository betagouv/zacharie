import { test, expect } from '../../utils/test';
import { resetDb } from '../../scripts/reset-db';
import { connectWith } from '../../utils/connect-with';
import { logoutAndConnect } from '../../utils/logout-and-connect';
import { ajouterVenteDon } from '../../utils/vente-don';

test.use({
  viewport: { width: 350, height: 667 },
  hasTouch: true,
  isMobile: true,
  launchOptions: { slowMo: 100 },
});

test.beforeEach(async () => {
  await resetDb('PREMIER_DETENTEUR');
});

test('Transmission hors-ligne — message explicite, badge, puis sync auto au retour en ligne', async ({
  page,
  context,
}) => {
  const feiId = 'ZACH-20250707-QZ6E0-155242';
  await connectWith(page, 'premier-detenteur@example.fr');
  await page.getByRole('link', { name: feiId }).click();

  await ajouterVenteDon(page, { destinataire: 'ETG 1 - 75000 Paris' });

  // Hors-ligne
  await context.setOffline(true);

  const transmettre = page.getByRole('button', { name: /^Transmettre/ });
  await transmettre.scrollIntoViewIfNeeded();
  await transmettre.click();

  // Hors ligne : la page dit clairement que rien n'est parti
  await expect(page.getByRole('heading', { name: /Fiche pas encore transmise à ETG 1/ })).toBeVisible({
    timeout: 10000,
  });
  await expect(page.getByText(/Votre appareil n'a pas de réseau/)).toBeVisible();
  await expect(page.getByText(/a été notifié de la transmission/)).toHaveCount(0);

  // La liste signale la fiche pas encore envoyée
  await page.getByRole('link', { name: 'Voir toutes les fiches' }).click();
  const carte = page.getByRole('link', { name: feiId });
  await expect(carte.getByText('Pas encore envoyée')).toBeVisible({ timeout: 10000 });

  // Retour en ligne : l'envoi part, le badge disparaît
  await context.setOffline(false);
  await expect(carte.getByText('Pas encore envoyée')).toHaveCount(0, { timeout: 15000 });

  // Sync attendue — reconnect ETG 1
  await logoutAndConnect(page, 'etg-1@example.fr');
  await expect(page.getByRole('link', { name: feiId })).toBeVisible({ timeout: 15000 });
});
