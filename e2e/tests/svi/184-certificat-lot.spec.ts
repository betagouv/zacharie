import { test, expect, type Page } from '../../utils/test';
import { resetDb } from '../../scripts/reset-db';
import { connectWith } from '../../utils/connect-with';

// Scenario 184 — Décision IPM1 / IPM2 en lot depuis le registre SVI.
// Seed SVI : la fiche est assignée à SVI 1, ses carcasses MM-001-001 et MM-001-002 (daims) sont sans
// décision. Le SVI les sélectionne dans le registre, les met en consigne en une fois (mêmes pièces et
// lésions, un poids par carcasse) : un seul certificat de consigne liste les 2 carcasses. Puis il les
// saisit en une fois : un seul certificat de saisie totale.

test.setTimeout(120_000);
test.use({ launchOptions: { slowMo: 100 } });

test.beforeEach(async () => {
  await resetDb('SVI');
});

const API_BASE = 'http://localhost:3291';
const feiId = 'ZACH-20250707-QZ6E0-185242';
const carcasse1 = `${feiId}_MM-001-001`;
const carcasse2 = `${feiId}_MM-001-002`;

type CertificatListe = Array<{
  certificat_id: string;
  type: string;
  CertificatCarcasses: Array<{ numero_bracelet: string }>;
}>;

async function certificatsDe(page: Page, zacharieCarcasseId: string): Promise<CertificatListe> {
  const cookies = await page.context().cookies();
  const cookie = cookies.find((c) => c.name === 'zacharie_express_jwt');
  const res = await page.request.get(`${API_BASE}/certificat/${zacharieCarcasseId}/all`, {
    headers: { Cookie: `zacharie_express_jwt=${cookie!.value}` },
  });
  return (await res.json()).data;
}

async function ouvrirLotDepuisLeRegistre(page: Page, action: RegExp) {
  await page.goto('http://localhost:3290/app/svi/carcasses');
  for (const bracelet of ['MM-001-001', 'MM-001-002']) {
    const checkbox = page.getByRole('row').filter({ hasText: bracelet }).getByRole('checkbox');
    await checkbox.scrollIntoViewIfNeeded();
    await checkbox.check();
  }
  await page.getByRole('button', { name: 'Actions' }).click();
  await page.getByRole('link', { name: action }).click();
  await expect(page).toHaveURL(/\/app\/svi\/carcasses\/lot/);
  await expect(page.getByText('Carcasses du lot (2)')).toBeVisible();
}

async function consignerLeLot(page: Page) {
  await ouvrirLotDepuisLeRegistre(page, /Mettre en consigne en lot \(IPM1\) \(2\)/);
  // une consigne en lot : pas de choix « Acceptée », pas de carcasse manquante
  await expect(page.getByLabel('Acceptée', { exact: true })).toHaveCount(0);
  await expect(page.getByText("Carcasse présentée à l'inspection *")).toHaveCount(0);

  const dateShortcut = page.getByRole('button', { name: /Cliquez ici/ }).first();
  await dateShortcut.scrollIntoViewIfNeeded();
  await dateShortcut.click();
  await page.locator('.input-for-search-prefilled-data__input-container').first().click();
  await page.getByRole('option').first().click();
  await page.locator('.input-for-search-prefilled-data__input-container').nth(1).click();
  await page.getByRole('option').first().click();
  await page.getByLabel(/Durée de la consigne/).fill('24');
  await page.getByLabel(/Durée de la consigne/).blur();
  // un poids par carcasse
  await page.getByLabel('MM-001-001', { exact: true }).fill('30');
  await page.getByLabel('MM-001-002', { exact: true }).fill('25');

  const saveBtn = page.getByRole('button', { name: 'Mettre en consigne les 2 carcasses' });
  await saveBtn.scrollIntoViewIfNeeded();
  await saveBtn.click();
  await expect(page.getByText('IPM1 enregistrée', { exact: true })).toBeVisible({ timeout: 15000 });
}

test('184 - IPM1 en lot : un seul certificat de consigne pour les 2 carcasses', async ({ page }) => {
  await connectWith(page, 'svi@example.fr');
  await expect(page).toHaveURL(/\/app\/svi/);
  await consignerLeLot(page);

  // les 2 carcasses ont le même certificat de consigne, qui les liste toutes les deux
  await expect
    .poll(
      async () => {
        const [certificats1, certificats2] = [
          await certificatsDe(page, carcasse1),
          await certificatsDe(page, carcasse2),
        ];
        if (certificats1.length !== 1 || certificats2.length !== 1) return null;
        return {
          meme: certificats1[0].certificat_id === certificats2[0].certificat_id,
          type: certificats1[0].type,
          bracelets: certificats1[0].CertificatCarcasses.map((c) => c.numero_bracelet).sort(),
        };
      },
      { timeout: 15000 }
    )
    .toEqual({ meme: true, type: 'CC', bracelets: ['MM-001-001', 'MM-001-002'] });

  // la fiche de la carcasse affiche le certificat du lot
  await page.getByRole('link', { name: /MM-001-002/ }).click();
  await expect(page).toHaveURL(/\/app\/svi\/carcasse-svi\//);
  await expect(page.getByText('Lot de 2 carcasses : MM-001-001, MM-001-002')).toBeVisible({ timeout: 10000 });
});

test('184 - IPM2 en lot : un seul certificat de saisie totale pour les 2 carcasses', async ({ page }) => {
  await connectWith(page, 'svi@example.fr');
  await expect(page).toHaveURL(/\/app\/svi/);
  await consignerLeLot(page);
  await expect.poll(async () => (await certificatsDe(page, carcasse2)).length, { timeout: 15000 }).toBe(1);

  await ouvrirLotDepuisLeRegistre(page, /IPM2 en lot \(2\)/);
  const dateShortcut = page.getByRole('button', { name: /Cliquez ici/ }).first();
  await dateShortcut.scrollIntoViewIfNeeded();
  await dateShortcut.click();
  // pièces et lésions reprises de la consigne du lot
  const saisieTotale = page.getByLabel('Saisie totale', { exact: true });
  await saisieTotale.scrollIntoViewIfNeeded();
  await saisieTotale.check({ force: true });

  const saveBtn = page.getByRole('button', { name: "Enregistrer l'IPM2 des 2 carcasses" });
  await saveBtn.scrollIntoViewIfNeeded();
  await saveBtn.click();
  await expect(page.getByText('IPM2 enregistrée', { exact: true })).toBeVisible({ timeout: 15000 });

  await expect
    .poll(
      async () => {
        const [certificats1, certificats2] = [
          await certificatsDe(page, carcasse1),
          await certificatsDe(page, carcasse2),
        ];
        const saisie1 = certificats1.find((c) => c.type === 'CST');
        const saisie2 = certificats2.find((c) => c.type === 'CST');
        if (!saisie1 || !saisie2) return null;
        return {
          meme: saisie1.certificat_id === saisie2.certificat_id,
          bracelets: saisie1.CertificatCarcasses.map((c) => c.numero_bracelet).sort(),
        };
      },
      { timeout: 15000 }
    )
    .toEqual({ meme: true, bracelets: ['MM-001-001', 'MM-001-002'] });
});
