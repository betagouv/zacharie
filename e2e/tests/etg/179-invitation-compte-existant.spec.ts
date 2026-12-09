import { test, expect, type Page } from '../../utils/test';
import { resetDb } from '../../scripts/reset-db';
import { connectWith } from '../../utils/connect-with';
import { logoutAndConnect } from '../../utils/logout-and-connect';

test.beforeEach(async () => {
  await resetDb('ETG');
});

test.use({ launchOptions: { slowMo: 100 } });

// etg-1@ (admin d'ETG 1) invite etg-2@, compte existant admin d'ETG 2 : etg-2@ n'est pas rattaché à ETG 1
// tant qu'il n'a pas accepté l'invitation
async function inviteEtg2DansEtg1(page: Page) {
  await connectWith(page, 'etg-1@example.fr');
  await expect(page).toHaveURL(/\/app\/etg/, { timeout: 15000 });
  await page.goto('http://localhost:3290/app/etg/entreprise/utilisateurs');

  const email = page.getByLabel('Inviter par email un nouvel utilisateur *');
  await email.scrollIntoViewIfNeeded();
  await email.fill('etg-2@example.fr');
  const inviteResponse = page.waitForResponse(
    (res) => res.url().includes('/user/invite-user') && res.request().method() === 'POST'
  );
  await page.getByRole('button', { name: 'Inviter', exact: true }).click();
  expect((await inviteResponse).ok()).toBe(true);

  // l'admin voit l'invitation en attente, sans pouvoir la valider à la place de l'invité
  await expect(page.getByText('etg-2@example.fr')).toBeVisible({ timeout: 10000 });
  await expect(page.getByText('Invitation envoyée')).toBeVisible({ timeout: 10000 });

  await logoutAndConnect(page, 'etg-2@example.fr');
  await expect(page).toHaveURL(/\/app\/etg/, { timeout: 15000 });
  await page.goto('http://localhost:3290/app/etg/entreprise/informations');
  await expect(page.getByText('Vous avez été invité à rejoindre cette entité')).toBeVisible({
    timeout: 10000,
  });
}

test("Un compte ETG existant invité dans une autre entité accepte l'invitation", async ({ page }) => {
  await inviteEtg2DansEtg1(page);

  const accepter = page.getByRole('button', { name: "Accepter l'invitation" });
  await accepter.scrollIntoViewIfNeeded();
  await accepter.click();

  await expect(page.getByText('Vous avez été invité à rejoindre cette entité')).toHaveCount(0, {
    timeout: 10000,
  });
  await expect(page.getByText('ETG 1').first()).toBeVisible();

  // ETG 1 apparaît dans les entités dont etg-2@ est membre
  await page.goto('http://localhost:3290/app/etg/entreprise/utilisateurs');
  await expect(page.getByText('Utilisateurs existants de ETG 1')).toBeVisible({ timeout: 10000 });
});

test("Un compte ETG existant invité dans une autre entité refuse l'invitation", async ({ page }) => {
  await inviteEtg2DansEtg1(page);

  page.once('dialog', (d) => d.accept());
  const refuser = page.getByRole('button', { name: 'Refuser' });
  await refuser.scrollIntoViewIfNeeded();
  await refuser.click();

  await expect(page.getByText('Vous avez été invité à rejoindre cette entité')).toHaveCount(0, {
    timeout: 10000,
  });

  await page.goto('http://localhost:3290/app/etg/entreprise/utilisateurs');
  await expect(page.getByText('Utilisateurs existants de ETG 2')).toBeVisible({ timeout: 10000 });
  await expect(page.getByText('Utilisateurs existants de ETG 1')).toHaveCount(0);
});
