import { test, expect } from '../../utils/test';
import dayjs from 'dayjs';
import 'dayjs/locale/fr';
import utc from 'dayjs/plugin/utc';
dayjs.extend(utc);
dayjs.locale('fr');
import { resetDb } from '../../scripts/reset-db';
import { connectWith } from '../../utils/connect-with';

test.use({
  viewport: { width: 350, height: 667 },
  hasTouch: true,
  isMobile: true,
  launchOptions: { slowMo: 100 },
});

test.beforeAll(async () => {
  await resetDb('EXAMINATEUR_INITIAL');
});

// Scenario 167 — l'examinateur renseigne les infos complémentaires d'une carcasse de grand gibier
test('Infos complémentaires — saisies, persistées au rouvrir, réservées au grand gibier', async ({
  page,
}) => {
  await connectWith(page, 'examinateur@example.fr');

  // Crée une fiche minimale avec 1 daim
  await page.getByRole('button', { name: 'Nouvelle fiche' }).first().click();
  await page.getByRole('button', { name: dayjs.utc().format('dddd DD MMMM') }).click();
  await page.getByRole('textbox', { name: 'Commune de prélèvement du gibier' }).fill('CHASS');
  await page.getByRole('button', { name: 'CHASSENARD' }).click();
  await page.getByRole('button', { name: 'Pierre Petit' }).click();
  await page.getByRole('button', { name: 'Continuer' }).first().click();

  await page.getByRole('button', { name: 'Ajouter une carcasse' }).click();
  await page.getByLabel('Espèce (grand et petit gibier)').selectOption('Daim');
  await page.getByRole('button', { name: /^MM-\d{3}-\d{3}$/ }).click();
  await page.getByRole('button', { name: 'Ajouter la carcasse' }).click();
  await page.getByRole('button', { name: 'Continuer' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Continuer' }).click();

  // Ouvrir la modale d'édition de la carcasse
  await page
    .getByRole('button', { name: /Daim N°/ })
    .first()
    .click();

  // Déplier les infos complémentaires, saisir sexe et poids
  const infosButton = page.getByRole('button', { name: 'Infos complémentaires (facultatif)' });
  await infosButton.scrollIntoViewIfNeeded();
  await infosButton.click();
  const sexe = page.getByLabel('Sexe', { exact: true });
  await sexe.scrollIntoViewIfNeeded();
  await sexe.selectOption({ label: 'Femelle' });
  const poids = page.getByLabel('Poids (kg)');
  await poids.scrollIntoViewIfNeeded();
  await poids.fill('52,5');
  await poids.blur();

  // Fermer la modale d'édition
  await page.getByRole('dialog').getByRole('button', { name: 'Terminer' }).click();

  // Rouvrir : les deux infos ont persisté (le bouton affiche le compteur)
  await page
    .getByRole('button', { name: /Daim N°/ })
    .first()
    .click();
  await expect(page.getByRole('button', { name: 'Infos complémentaires (2)' })).toBeVisible({
    timeout: 10000,
  });

  // Petit gibier : pas d'infos complémentaires
  await page.getByLabel('Espèce du gibier').selectOption('Pigeons');
  await expect(page.getByRole('button', { name: /Infos complémentaires/ })).toHaveCount(0);

  // Retour au grand gibier : les infos ont été remises à zéro
  await page.getByLabel('Espèce du gibier').selectOption('Daim');
  await expect(page.getByRole('button', { name: 'Infos complémentaires (facultatif)' })).toBeVisible();
});
