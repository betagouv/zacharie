import { test, expect } from '../../utils/test';
import { resetDb } from '../../scripts/reset-db';
import { connectWith } from '../../utils/connect-with';
import { logoutAndConnect } from '../../utils/logout-and-connect';

// Scenario 160 — FTP de confirmation LVD → LNR.
// Seed LABORATOIRE_FTP_RECUE : laboratoire@example.fr (Laboratoire 1, LVD) a réceptionné la FTP
// F-26-SVI01-0001 ; lnr@example.fr travaille pour le LNR. Sur un non négatif, le LVD indique le
// nombre de larves, la date d'envoi, les modalités de transmission et les conditions de conservation :
// la fiche de confirmation part d'office au LNR avec ces informations. « Analyse impossible » se choisit
// dans la même modale que les autres résultats. Le SVI voit passer la fiche de confirmation sur son
// pool, sans lien : elle appartient au laboratoire.

test.setTimeout(120_000);
test.use({ launchOptions: { slowMo: 100 } });

test.beforeEach(async () => {
  await resetDb('LABORATOIRE_FTP_RECUE');
});

test('Le LVD renseigne l’envoi au LNR avec le résultat non négatif, le LNR le lit sur la fiche', async ({
  page,
}) => {
  await connectWith(page, 'laboratoire@example.fr');
  await expect(page).toHaveURL(/\/app\/laboratoire/);
  await page.goto('/app/laboratoire/ftp/F-26-SVI01-0001');

  // Plus petit bloc qui porte à la fois la référence du pool et son bouton de saisie : la carte du pool
  const carte = page
    .locator('div')
    .filter({ has: page.getByRole('link', { name: 'P-26-SVI01-0002' }) })
    .filter({ has: page.getByRole('button', { name: 'Saisir le résultat' }) })
    .last();
  await carte.getByRole('button', { name: 'Saisir le résultat' }).scrollIntoViewIfNeeded();
  await carte.getByRole('button', { name: 'Saisir le résultat' }).click();

  const modale = page.getByRole('dialog', { name: 'Résultat du pool P-26-SVI01-0002' });
  await modale.getByText('Non négatif — à confirmer par le LNR', { exact: true }).click();

  const transmettre = modale.getByRole('button', { name: 'Enregistrer et transmettre au LNR' });
  // Nombre de larves et conditions de conservation sont obligatoires
  await expect(transmettre).toBeDisabled();
  await modale.getByLabel('Nombre de larves découvertes dans le pool').fill('3');
  await expect(transmettre).toBeDisabled();

  await modale.getByLabel("Date d'envoi des échantillons").fill('2026-10-28');
  await modale.getByLabel("Date d'envoi des échantillons").blur();
  await modale.getByLabel('Modalités de transmission (optionnel)').fill('Chronopost, colis isotherme');
  await modale
    .getByLabel("Conditions de conservation de l'élément parasitaire")
    .fill('Larves dans l’éthanol à 70 %, sous froid positif');
  await transmettre.scrollIntoViewIfNeeded();
  await transmettre.click();

  await expect(page.getByText('Résultat non négatif enregistré')).toBeVisible({ timeout: 10000 });
  await page.getByRole('link', { name: 'Voir la fiche' }).click();
  await expect(page).toHaveURL(/\/app\/laboratoire\/ftp\/F-\d{2}-LV01-\d+/);
  const urlFicheConfirmation = new URL(page.url()).pathname;

  await expect(page.getByText('28/10/2026').first()).toBeVisible({ timeout: 10000 });
  await expect(page.getByText('Chronopost, colis isotherme')).toBeVisible();
  await expect(page.getByText('Larves dans l’éthanol à 70 %, sous froid positif')).toBeVisible();

  // Le LNR reçoit la fiche avec les mêmes informations
  await logoutAndConnect(page, 'lnr@example.fr');
  await expect(page).toHaveURL(/\/app\/laboratoire/);
  await page.goto(urlFicheConfirmation);
  await expect(page.getByText('28/10/2026').first()).toBeVisible({ timeout: 10000 });
  await expect(page.getByText('Chronopost, colis isotherme')).toBeVisible();
  await expect(page.getByText('Larves dans l’éthanol à 70 %, sous froid positif')).toBeVisible();
  await expect(page.getByText('Larves comptées par le laboratoire agréé : 3')).toBeVisible();

  // Côté SVI, la chaîne du pool et de l'échantillon mène toujours à sa propre FTP ; la fiche de
  // confirmation du laboratoire apparaît dans les transmissions, sans lien
  const numeroConfirmation = urlFicheConfirmation.split('/').pop()!;
  await logoutAndConnect(page, 'svi@example.fr');
  await expect(page).toHaveURL(/\/app\/svi/);
  await page.goto('/app/svi/trichine/pools/P-26-SVI01-0002');
  const chainePool = page.getByRole('navigation', { name: 'Chaîne de traçabilité' });
  await expect(chainePool.getByRole('link', { name: /F-26-SVI01-0001/ })).toBeVisible({ timeout: 10000 });
  await expect(page.getByText(`Confirmation LNR ${numeroConfirmation}`)).toBeVisible();
  await expect(page.getByRole('link', { name: numeroConfirmation })).toHaveCount(0);

  await page.goto('/app/svi/trichine/echantillons/E-26-SVI01-0003');
  const chaineEchantillon = page.getByRole('navigation', { name: 'Chaîne de traçabilité' });
  await expect(chaineEchantillon.getByRole('link', { name: /F-26-SVI01-0001/ })).toBeVisible({
    timeout: 10000,
  });
  await expect(page.getByRole('link', { name: numeroConfirmation })).toHaveCount(0);

  await page.goto('/app/svi/trichine/pools');
  await expect(page.getByText(`Confirmation LNR ${numeroConfirmation}`)).toBeVisible({ timeout: 10000 });
  await expect(page.getByRole('link', { name: numeroConfirmation })).toHaveCount(0);
});

test('Le LVD enregistre une analyse impossible depuis la modale de résultat, dates d’analyse contrôlées', async ({
  page,
}) => {
  await connectWith(page, 'laboratoire@example.fr');
  await expect(page).toHaveURL(/\/app\/laboratoire/);
  await page.goto('/app/laboratoire/ftp/F-26-SVI01-0001');

  const carte = page
    .locator('div')
    .filter({ has: page.getByRole('link', { name: 'P-26-SVI01-0001' }) })
    .filter({ has: page.getByRole('button', { name: 'Saisir le résultat' }) })
    .last();
  await expect(carte.getByRole('button', { name: 'Refuser ce pool' })).toHaveCount(0);
  await carte.getByRole('button', { name: 'Saisir le résultat' }).scrollIntoViewIfNeeded();
  await carte.getByRole('button', { name: 'Saisir le résultat' }).click();

  const modale = page.getByRole('dialog', { name: 'Résultat du pool P-26-SVI01-0001' });
  const enregistrer = modale.getByRole('button', { name: 'Enregistrer le résultat' });

  // Un début d'analyse après la fin bloque l'enregistrement
  await modale.getByText('Négatif', { exact: true }).click();
  await modale.getByLabel("Début d'analyse (optionnel)").fill('2026-07-03');
  await modale.getByLabel("Début d'analyse (optionnel)").blur();
  await modale.getByLabel("Fin d'analyse (optionnel)").fill('2026-07-02');
  await modale.getByLabel("Fin d'analyse (optionnel)").blur();
  await expect(modale.getByText('La fin doit suivre le début d’analyse')).toBeVisible();
  await expect(enregistrer).toBeDisabled();

  // Analyse impossible : seule la raison est demandée
  await modale.getByText(/^Analyse impossible/).click();
  await expect(modale.getByLabel("Fin d'analyse (optionnel)")).toHaveCount(0);
  await expect(enregistrer).toBeDisabled();
  await modale.getByLabel('Raison de l’analyse impossible').fill('Échantillon putréfié');
  await enregistrer.scrollIntoViewIfNeeded();
  await enregistrer.click();

  await expect(page.getByText('Analyse impossible enregistrée, l’émetteur a été notifié')).toBeVisible({
    timeout: 10000,
  });
  await expect(page.getByText('Raison du refus : Échantillon putréfié')).toBeVisible({ timeout: 10000 });
});
