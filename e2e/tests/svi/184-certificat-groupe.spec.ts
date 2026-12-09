import { test, expect, type Page } from '../../utils/test';
import { resetDb } from '../../scripts/reset-db';
import { connectWith } from '../../utils/connect-with';

// Scenario 184 — Certificat groupé émis par le SVI depuis la fiche.
// Seed SVI_CONSIGNE : la fiche est assignée à SVI 1, la carcasse MM-001-001 a une IPM1 « Mise en
// consigne » signée. Le SVI consigne aussi MM-001-002 (IPM1 carcasse par carcasse), puis émet depuis la
// fiche un seul certificat de consigne pour les 2 carcasses, en plus de leurs certificats individuels.

test.setTimeout(120_000);
test.use({ launchOptions: { slowMo: 100 } });

test.beforeEach(async () => {
  await resetDb('SVI_CONSIGNE');
});

const API_BASE = 'http://localhost:3291';
const feiId = 'ZACH-20250707-QZ6E0-185242';
const carcasse1 = `${feiId}_MM-001-001`;
const carcasse2 = `${feiId}_MM-001-002`;

type CertificatListe = Array<{
  certificat_id: string;
  type: string;
  groupe: boolean;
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

async function consignerMM002(page: Page) {
  await page.getByRole('link', { name: feiId }).click();
  await page.getByRole('button', { name: /Daim.*MM-001-002/ }).click();
  await expect(page).toHaveURL(/\/app\/svi\/carcasse-svi\//);
  const dateShortcut = page.getByRole('button', { name: /Cliquez ici/ }).first();
  await dateShortcut.scrollIntoViewIfNeeded();
  await dateShortcut.click();
  await page.getByLabel(/Durée de la consigne/).fill('24');
  await page.getByLabel(/Durée de la consigne/).blur();
  await page.locator('.input-for-search-prefilled-data__input-container').first().click();
  await page.getByRole('option').first().click();
  await page.locator('.input-for-search-prefilled-data__input-container').nth(1).click();
  await page.getByRole('option').first().click();
  const saveBtn = page.getByRole('button', { name: 'Enregistrer' }).first();
  await saveBtn.scrollIntoViewIfNeeded();
  await saveBtn.click();
  await expect(page.getByText('Elle a été envoyée au serveur.')).toBeVisible({ timeout: 15000 });
}

test('184 - Certificat de consigne groupé pour 2 carcasses de la fiche', async ({ page }) => {
  await connectWith(page, 'svi@example.fr');
  await expect(page).toHaveURL(/\/app\/svi/);
  await consignerMM002(page);

  await page.goto('http://localhost:3290/app/svi');
  await page.getByRole('link', { name: feiId }).click();
  const consignees = page.getByRole('button', { name: 'Carcasses consignées (2)' });
  await consignees.scrollIntoViewIfNeeded();
  await consignees.click();

  // seules les carcasses consignées peuvent être cochées
  await expect(page.getByRole('checkbox', { name: /MM-001-003 au certificat/ })).toBeDisabled();
  for (const bracelet of ['MM-001-001', 'MM-001-002']) {
    await page.getByRole('checkbox', { name: `Ajouter la carcasse ${bracelet} au certificat` }).check();
  }
  await page.getByRole('button', { name: 'Émettre le certificat (2 carcasses)' }).click();
  await expect(page.getByText(/Certificat n° .+ émis pour 2 carcasses/)).toBeVisible({ timeout: 10000 });

  // le même certificat groupé est rattaché aux 2 carcasses, et les liste toutes les deux
  const groupe1 = (await certificatsDe(page, carcasse1)).find((c) => c.groupe);
  const groupe2 = (await certificatsDe(page, carcasse2)).find((c) => c.groupe);
  expect(groupe1?.type).toBe('CC');
  expect(groupe1?.certificat_id).toBe(groupe2?.certificat_id);
  expect(groupe1?.CertificatCarcasses.map((c) => c.numero_bracelet).sort()).toEqual([
    'MM-001-001',
    'MM-001-002',
  ]);
  // MM-001-002 garde aussi son certificat de consigne individuel
  await expect
    .poll(async () => (await certificatsDe(page, carcasse2)).filter((c) => !c.groupe).map((c) => c.type), {
      timeout: 15000,
    })
    .toEqual(['CC']);
});
