import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { test, expect } from '../../utils/test';
import { resetDb } from '../../scripts/reset-db';
import { connectWith } from '../../utils/connect-with';

// Scenario 176 — Le SVI et l'ETG téléchargent un extrait PDF de la fiche depuis sa page (bouton en bas
// de page), une fois la transmission clôturée : chaque carcasse y a sa décision.

test.use({ launchOptions: { slowMo: 100 } });

async function ouvrirFiche(page: Page, email: string, role: 'svi' | 'etg', feiId: string) {
  await connectWith(page, email);
  await expect(page).toHaveURL(new RegExp(`/app/${role}`));
  await page
    .getByRole('link', { name: new RegExp(feiId) })
    .first()
    .click();
  await expect(page).toHaveURL(new RegExp(`/app/${role}/fei/${feiId}/`));
}

async function telechargerPdf(page: Page, feiId: string) {
  const bouton = page.getByRole('button', { name: 'Télécharger la fiche en PDF' });
  await bouton.scrollIntoViewIfNeeded();
  const downloadPromise = page.waitForEvent('download');
  await bouton.click();
  const download = await downloadPromise;

  expect(download.suggestedFilename()).toBe(`fiche-${feiId}.pdf`);
  expect(
    readFileSync(await download.path())
      .subarray(0, 4)
      .toString()
  ).toBe('%PDF');
}

async function attendreBasDePageSansBouton(page: Page) {
  // la page est chargée jusqu'en bas, là où le bouton apparaît une fois la transmission clôturée
  await expect(page.getByRole('link', { name: 'Voir toutes mes fiches' }).last()).toBeVisible({
    timeout: 10000,
  });
  await expect(page.getByRole('button', { name: 'Télécharger la fiche en PDF' })).toHaveCount(0);
}

test('SVI : fiche clôturée, télécharger la fiche en PDF', async ({ page }) => {
  await resetDb('SVI_CLOSED');
  const feiId = 'ZACH-20250707-QZ6E0-205242';
  await ouvrirFiche(page, 'svi@example.fr', 'svi', feiId);
  await telechargerPdf(page, feiId);
});

test('SVI : fiche pas encore clôturée, pas de bouton', async ({ page }) => {
  await resetDb('SVI');
  await ouvrirFiche(page, 'svi@example.fr', 'svi', 'ZACH-20250707-QZ6E0-185242');
  await attendreBasDePageSansBouton(page);
});

test('ETG : toutes les carcasses refusées, télécharger la fiche en PDF', async ({ page }) => {
  await resetDb('ETG_REFUSED');
  const feiId = 'ZACH-20250707-QZ6E0-215242';
  await ouvrirFiche(page, 'etg-1@example.fr', 'etg', feiId);
  await telechargerPdf(page, feiId);
});

test('ETG : carcasses prises en charge mais pas encore décidées, pas de bouton', async ({ page }) => {
  await resetDb('ETG_TAKEN_CHARGE');
  await ouvrirFiche(page, 'etg-1@example.fr', 'etg', 'ZACH-20250707-QZ6E0-235242');
  await attendreBasDePageSansBouton(page);
});
