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
// pool, sa fiche et l'assistant de 2e intention, sans lien : elle appartient au laboratoire. Une fois le
// résultat confirmé, c'est le LNR que le SVI lit à côté du résultat.

test.setTimeout(180_000);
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
  // L'assistant de 2e intention lit les carcasses du store local, chargées depuis la liste des fiches
  await expect(page.getByRole('link', { name: 'ZACH-20250707-QZ6E0-185242' })).toBeVisible({
    timeout: 10000,
  });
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

  // Liste des pools, fiche du SVI, assistant de 2e intention : le numéro s'affiche, sans lien
  for (const chemin of ['pools', 'ftp/F-26-SVI01-0001', 'pools/P-26-SVI01-0002/2e-intention']) {
    await page.goto(`/app/svi/trichine/${chemin}`);
    await expect(page.getByText(`Confirmation LNR ${numeroConfirmation}`)).toBeVisible({ timeout: 10000 });
    await expect(page.getByRole('link', { name: numeroConfirmation })).toHaveCount(0);
  }

  // Le LNR réceptionne le colis et confirme la trichine
  await logoutAndConnect(page, 'lnr@example.fr');
  await expect(page).toHaveURL(/\/app\/laboratoire/);
  await page.goto(urlFicheConfirmation);
  await page.getByRole('button', { name: 'Confirmer la réception' }).scrollIntoViewIfNeeded();
  await page.getByRole('button', { name: 'Confirmer la réception' }).click();
  await expect(page.getByText('Réception confirmée, vous pouvez saisir les résultats')).toBeVisible({
    timeout: 10000,
  });
  await page.getByRole('button', { name: 'Saisir le résultat de confirmation' }).scrollIntoViewIfNeeded();
  await page.getByRole('button', { name: 'Saisir le résultat de confirmation' }).click();
  const modaleLnr = page.getByRole('dialog', { name: 'Résultat de confirmation du pool P-26-SVI01-0002' });
  await modaleLnr.getByText('Positif — trichine confirmée', { exact: true }).click();
  await modaleLnr.getByRole('button', { name: 'Enregistrer le résultat' }).scrollIntoViewIfNeeded();
  await modaleLnr.getByRole('button', { name: 'Enregistrer le résultat' }).click();
  await expect(page.getByText('Résultat enregistré, l’émetteur a été notifié')).toBeVisible({
    timeout: 10000,
  });

  // Côté SVI, le résultat est celui du LNR ; la chaîne garde le laboratoire à qui le SVI a écrit
  await logoutAndConnect(page, 'svi@example.fr');
  await expect(page).toHaveURL(/\/app\/svi/);
  await page.goto('/app/svi/trichine/pools/P-26-SVI01-0002');
  const resultat = page.locator('section').filter({
    has: page.getByRole('heading', { name: "Résultat d'analyse", exact: true }),
  });
  await expect(resultat.getByText('LNR Parasites')).toBeVisible({ timeout: 10000 });
  await expect(chainePool.getByText('Laboratoire 1')).toBeVisible();

  await page.goto('/app/svi/trichine/echantillons/E-26-SVI01-0003');
  await expect(page.getByText('LNR Parasites')).toBeVisible({ timeout: 10000 });
  await expect(chaineEchantillon.getByText('Laboratoire 1')).toBeVisible();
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
