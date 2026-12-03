import { expect, type Page } from '@playwright/test';
import { connectWith } from './connect-with';

export async function logoutAndConnect(page: Page, email: string, password: string = 'secret-secret') {
  // Tant que des modifications ne sont pas envoyées, « Déconnexion » ouvre une modale d'avertissement :
  // comme un utilisateur, on attend la fin de la synchro (indicateur de test des layouts de rôle).
  await expect(page.getByText('Synchronisation en cours', { exact: true })).toBeHidden({ timeout: 30000 });
  // In mobile viewport, the DSFR header hides quick-access items behind a "Menu" button.
  // In desktop viewport, "Déconnexion" is directly visible — no hamburger menu.
  const menuBtn = page.getByRole('button', { name: 'Menu' });
  if (await menuBtn.isVisible({ timeout: 2000 }).catch(() => false)) {
    await menuBtn.click();
  }
  await page.getByRole('button', { name: 'Déconnexion' }).click();
  // Let the in-app redirect fire on its own — no page.goto fallback, so any
  // regression of the logout/redirect path fails loudly here.
  await page.waitForURL(/\/app\/connexion/, { timeout: 15000 });
  await connectWith(page, email, password);
}
