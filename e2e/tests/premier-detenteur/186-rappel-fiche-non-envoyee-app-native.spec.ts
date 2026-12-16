import { test, expect } from '../../utils/test';
import type { Page } from '@playwright/test';
import { resetDb } from '../../scripts/reset-db';
import { connectWith } from '../../utils/connect-with';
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

// Dernier état « rappel fiche non envoyée » envoyé à l'app native (expo/services/unsent-reminders.ts).
const dernierRappel = (page: Page) =>
  page.evaluate(() => {
    const messages = (window as unknown as { __messagesNatifs: Array<string> }).__messagesNatifs;
    const rappels = messages
      .filter((message) => message.includes('unsent-reminder'))
      .map((message) => JSON.parse(message) as { pending: boolean });
    return rappels.at(-1)?.pending ?? null;
  });

test('app mobile : rappel programmé après une transmission hors ligne, annulé une fois la fiche envoyée', async ({
  page,
  context,
}) => {
  // Simule la WebView Expo avant le chargement de l'app, en gardant les messages envoyés.
  await page.addInitScript(() => {
    const messages: Array<string> = [];
    (window as unknown as { __messagesNatifs: Array<string> }).__messagesNatifs = messages;
    (
      window as unknown as { ReactNativeWebView: { postMessage: (message: string) => void } }
    ).ReactNativeWebView = {
      postMessage(message: string) {
        messages.push(message);
      },
    };
  });
  const feiId = 'ZACH-20250707-QZ6E0-155242';
  await connectWith(page, 'premier-detenteur@example.fr');
  await page.getByRole('link', { name: feiId }).click();

  await ajouterVenteDon(page, { destinataire: 'ETG 1 - 75000 Paris' });

  // En ligne, rien à rappeler
  await expect.poll(() => dernierRappel(page), { timeout: 10000 }).toBe(false);

  await context.setOffline(true);
  const transmettre = page.getByRole('button', { name: /^Transmettre/ });
  await transmettre.scrollIntoViewIfNeeded();
  await transmettre.click();
  await expect(page.getByRole('heading', { name: /Fiche pas encore transmise à ETG 1/ })).toBeVisible({
    timeout: 10000,
  });

  // Hors ligne avec une fiche à envoyer : rappel programmé
  await expect.poll(() => dernierRappel(page), { timeout: 10000 }).toBe(true);

  // Retour en ligne : la fiche part, le rappel est annulé
  await context.setOffline(false);
  await expect(page.getByText(/a été notifié de la transmission/)).toBeVisible({ timeout: 15000 });
  await expect.poll(() => dernierRappel(page), { timeout: 15000 }).toBe(false);
});
