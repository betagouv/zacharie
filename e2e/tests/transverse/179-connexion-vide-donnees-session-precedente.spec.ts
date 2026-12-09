import { test, expect, type Page } from '../../utils/test';
import { resetDb } from '../../scripts/reset-db';
import { connectWith } from '../../utils/connect-with';

// Scenario 179 — Une session précédente terminée sans déconnexion (appareil partagé, session expirée)
// laisse ses fiches dans le store local. Le compte suivant qui se connecte sur le même appareil ne
// doit ni les voir ni les synchroniser : la connexion efface ces données avant d'installer le compte.
// La réinitialisation du mot de passe passe par le même nettoyage.

test.beforeAll(async () => {
  await resetDb('PREMIER_DETENTEUR');
});

test.use({
  viewport: { width: 350, height: 667 },
  hasTouch: true,
  isMobile: true,
});

async function keyvalContainsString(page: Page, needle: string): Promise<boolean> {
  return page.evaluate(
    (needleArg) =>
      new Promise<boolean>((resolve) => {
        const req = indexedDB.open('keyval-store');
        req.onsuccess = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains('keyval')) {
            db.close();
            resolve(false);
            return;
          }
          const tx = db.transaction('keyval', 'readonly');
          const valuesReq = tx.objectStore('keyval').getAll();
          valuesReq.onsuccess = () => {
            const serialized = JSON.stringify(valuesReq.result);
            db.close();
            resolve(serialized.includes(needleArg));
          };
          valuesReq.onerror = () => {
            db.close();
            resolve(false);
          };
        };
        req.onerror = () => resolve(false);
      }),
    needle
  );
}

test('La connexion efface les données locales d’une session précédente non déconnectée', async ({
  page,
  context,
}) => {
  const feiPD = 'ZACH-20250707-QZ6E0-155242';

  // 1. Le premier détenteur se connecte : sa fiche est dans le store local.
  await connectWith(page, 'premier-detenteur@example.fr');
  await expect(page).toHaveURL('http://localhost:3290/app/chasseur');
  await expect(page.getByRole('link', { name: feiPD })).toBeVisible();
  expect(await keyvalContainsString(page, feiPD)).toBe(true);

  // 2. La session se termine sans déconnexion : plus de cookie de session ni d'utilisateur local,
  //    mais les fiches restent dans IndexedDB.
  await context.clearCookies();
  await page.evaluate(() => window.localStorage.removeItem('zacharie-zustand-user-store'));

  // 3. Un autre compte se connecte sur le même appareil.
  await connectWith(page, 'etg-1@example.fr');
  await expect(page).toHaveURL(/\/app\/etg/);

  // 4. La fiche du premier détenteur n'est plus dans le store local.
  await expect.poll(() => keyvalContainsString(page, feiPD), { timeout: 10000 }).toBe(false);
});
