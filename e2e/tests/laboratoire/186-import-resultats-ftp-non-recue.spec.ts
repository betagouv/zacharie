import { test, expect } from '../../utils/test';
import { resetDb } from '../../scripts/reset-db';
import { connectWith } from '../../utils/connect-with';

// Scenario 186 — Import de résultats sur une FTP pas encore réceptionnée.
// Seed LABORATOIRE_FTP_ENVOYEE : le SVI 1 a envoyé la FTP F-26-SVI01-0001 à laboratoire@example.fr
// (Laboratoire 1, LVD), qui ne l'a pas réceptionnée. Deux pools sans résultat : P-26-SVI01-0001
// et P-26-SVI01-0002. Rendre un résultat vaut réception : l'import réceptionne la fiche, applique
// les résultats, puis la clôture.

test.setTimeout(120_000);
test.use({ launchOptions: { slowMo: 100 } });

test.beforeEach(async () => {
  await resetDb('LABORATOIRE_FTP_ENVOYEE');
});

const API_BASE = 'http://localhost:3291';

test("L'import réceptionne puis clôture une fiche encore en attente de réception", async ({ page }) => {
  await connectWith(page, 'laboratoire@example.fr');
  await expect(page).toHaveURL(/\/app\/laboratoire/);
  await page
    .getByRole('navigation', { name: 'Navigation laboratoire' })
    .getByRole('link', { name: 'Importer', exact: true })
    .click();
  await expect(page.getByRole('heading', { name: "Importer des résultats d'analyse" })).toBeVisible();

  await page.locator('input[type="file"]').setInputFiles({
    name: 'resultats.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(
      ['reference_pool;resultat_analyse', 'P-26-SVI01-0001;negatif', 'P-26-SVI01-0002;negatif'].join('\n'),
      'utf-8'
    ),
  });

  await expect(
    page.getByRole('row').filter({ hasText: 'P-26-SVI01-0002' }).getByText('À importer')
  ).toBeVisible({ timeout: 10000 });
  await expect(page.getByText('Fiche(s) réceptionnée(s) : F-26-SVI01-0001')).toBeVisible();
  await expect(page.getByText('Fiche(s) clôturée(s) : F-26-SVI01-0001')).toBeVisible();

  const importer = page.getByRole('button', { name: 'Importer 2 résultat(s)' });
  await importer.scrollIntoViewIfNeeded();
  await importer.click();
  await expect(page.getByText('2 appliqué(s), 0 ignoré(s), 0 en erreur.')).toBeVisible({ timeout: 10000 });

  const cookies = await page.context().cookies();
  const jwt = cookies.find((c) => c.name === 'zacharie_express_jwt');
  const res = await page.request.get(`${API_BASE}/laboratoire/ftp`, {
    headers: { Cookie: `zacharie_express_jwt=${jwt!.value}` },
  });
  expect(res.status()).toBe(200);
  const body = await res.json();
  const ftp = body.data.ftps.find(
    (candidate: { numero_fiche: string }) => candidate.numero_fiche === 'F-26-SVI01-0001'
  );
  expect(ftp.statut_logistique).toBe('TRAITEE');
});
