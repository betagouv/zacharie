import { test, expect } from '../../utils/test';
import { resetDb } from '../../scripts/reset-db';
import { connectWith } from '../../utils/connect-with';
import { logoutAndConnect } from '../../utils/logout-and-connect';
import {
  openVenteDon,
  venteDonModal,
  selectDestinataire,
  allerAEtape,
  enregistrerVenteDon,
} from '../../utils/vente-don';

test.use({
  viewport: { width: 350, height: 667 },
  hasTouch: true,
  isMobile: true,
  launchOptions: { slowMo: 100 },
});

// Le premier détenteur partage le gibier entre chasseurs : il saisit leur prénom, nom et email, la fiche est
// clôturée. Un chasseur inscrit sur Zacharie retrouve la fiche, clôturée, dans son application.
// Seed PREMIER_DETENTEUR : premier-detenteur@ est premier détenteur de la fiche, en son nom propre.
// examinateur-premier-detenteur@ est un autre chasseur, étranger à la fiche.
const feiId = 'ZACH-20250707-QZ6E0-155242';
const chasseurInscrit = 'examinateur-premier-detenteur@example.fr';
const chasseurPasInscrit = 'ami-chasseur@example.fr';

test.beforeEach(async ({ page }) => {
  await resetDb('PREMIER_DETENTEUR');
  await connectWith(page, 'premier-detenteur@example.fr');
  await page.getByRole('link', { name: feiId }).click();
  await openVenteDon(page);
  await selectDestinataire(page, 'Partage entre chasseurs');
});

async function ajouterChasseur(
  modal: ReturnType<typeof venteDonModal>,
  chasseur: { prenom: string; nom: string; email: string }
) {
  // « Nom » est une liste avec saisie libre : un nom inconnu se crée par « Ajouter "…" »
  const nom = modal.locator('#partage-entre-chasseurs-nom');
  await nom.scrollIntoViewIfNeeded();
  await nom.fill(chasseur.nom);
  await nom.page().getByText(`Ajouter "${chasseur.nom}"`).click();
  await modal.getByLabel('Prénom').fill(chasseur.prenom);
  await modal.getByLabel('Email', { exact: true }).fill(chasseur.email);
  await modal.getByRole('button', { name: 'Ajouter', exact: true }).click();
  await expect(
    modal.getByRole('button', { name: `Retirer ${chasseur.nom} ${chasseur.prenom}` })
  ).toBeVisible();
}

test('Sans chasseur, la fiche est clôturée sans être envoyée', async ({ page }) => {
  // les chasseurs se saisissent dans l'étape « Chasseurs », après le choix du destinataire : elle est facultative
  await allerAEtape(page, 'Chasseurs');
  await allerAEtape(page, 'Carcasses');
  await enregistrerVenteDon(page);

  const cloturer = page.getByRole('button', { name: /^Clôturer/ });
  await expect(cloturer).toBeVisible({ timeout: 10000 });
  await cloturer.scrollIntoViewIfNeeded();
  await cloturer.click();
  await expect(page).toHaveURL(new RegExp(`/app/chasseur/fei/${feiId}/envoy`), { timeout: 10000 });
  await expect(page.getByRole('heading', { name: 'Votre fiche est clôturée' })).toBeVisible({
    timeout: 10000,
  });
});

test('Un chasseur sans nom ou avec une adresse invalide est refusé', async ({ page }) => {
  await allerAEtape(page, 'Chasseurs');
  const modal = venteDonModal(page);
  const email = modal.getByLabel('Email', { exact: true });
  await email.scrollIntoViewIfNeeded();
  await email.fill('pas-un-email');
  await modal.getByRole('button', { name: 'Ajouter', exact: true }).click();
  await expect(modal.getByText('Veuillez renseigner le nom')).toBeVisible();
  await expect(modal.getByText('Veuillez renseigner le prénom')).toBeVisible();
  await expect(modal.getByText('Adresse email invalide')).toBeVisible();
  await expect(modal.getByRole('table', { name: 'Chasseurs avec qui le gibier est partagé' })).toHaveCount(0);
});

test('Le partage clôture la fiche et le chasseur inscrit la retrouve', async ({ page }) => {
  await allerAEtape(page, 'Chasseurs');
  const modal = venteDonModal(page);
  await ajouterChasseur(modal, { prenom: 'Paul', nom: 'Inscrit', email: chasseurInscrit });
  await ajouterChasseur(modal, { prenom: 'Jean', nom: 'Ami', email: chasseurPasInscrit });
  const tableau = modal.getByRole('table', { name: 'Chasseurs avec qui le gibier est partagé' });
  await expect(tableau.getByRole('row', { name: `Inscrit Paul ${chasseurInscrit}` })).toBeVisible();
  await expect(tableau.getByRole('row', { name: `Ami Jean ${chasseurPasInscrit}` })).toBeVisible();

  // ni stockage ni transport : l'étape « Carcasses » est la dernière
  await allerAEtape(page, 'Carcasses');
  await enregistrerVenteDon(page);
  await expect(page.getByText('Paul Inscrit, Jean Ami')).toBeVisible({ timeout: 10000 });

  const cloturer = page.getByRole('button', { name: /^Clôturer/ });
  await expect(cloturer).toBeVisible({ timeout: 10000 });
  await expect(page.getByRole('button', { name: /^Transmettre/ })).toHaveCount(0);
  // pas de balise de synchro sur la page de clôture : on attend que le partage parte au serveur,
  // sinon la déconnexion le jetterait
  const partageSynchronise = page.waitForResponse(
    (response) =>
      response.url().includes('/sync') &&
      response.request().method() === 'POST' &&
      (response.request().postData() ?? '').includes(chasseurInscrit) &&
      response.ok(),
    { timeout: 15000 }
  );
  await cloturer.scrollIntoViewIfNeeded();
  await cloturer.click();
  await expect(page).toHaveURL(new RegExp(`/app/chasseur/fei/${feiId}/envoy`), { timeout: 10000 });
  await expect(page.getByRole('heading', { name: 'Votre fiche est clôturée' })).toBeVisible({
    timeout: 10000,
  });

  await partageSynchronise;

  await logoutAndConnect(page, chasseurInscrit);
  const lienFiche = page.getByRole('link', { name: feiId });
  await expect(lienFiche).toBeVisible({ timeout: 10000 });
  await lienFiche.click();
  await expect(page.getByText('Partage entre chasseurs').first()).toBeVisible({ timeout: 10000 });
});
