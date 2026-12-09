import { test, expect } from '../../utils/test';
import dayjs from 'dayjs';
import 'dayjs/locale/fr';
import utc from 'dayjs/plugin/utc';
dayjs.extend(utc);
dayjs.locale('fr');
import type { Page } from '@playwright/test';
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

// Ajoute un daim avec une anomalie et vérifie que sa gravité s'affiche dès la sélection.
// Renvoie le numéro de marquage de la carcasse.
async function ajouterDaimAvecAnomalie(
  page: Page,
  { site, anomalie, message }: { site: string; anomalie: string; message: RegExp }
) {
  await page.getByRole('button', { name: 'Ajouter une carcasse' }).click();
  await page.getByLabel('Espèce (grand et petit gibier)').selectOption('Daim');
  const numeroButton = page.getByRole('button', { name: /^MM-\d{3}-\d{3}$/ });
  const numero = (await numeroButton.textContent())!.trim();
  await numeroButton.click();
  await page.getByRole('button', { name: 'Ajouter une anomalie (facultatif)' }).click();
  await page.getByRole('button', { name: site }).click();
  await expect(page.getByText(message)).toBeHidden();
  await page.getByRole('button', { name: anomalie, exact: true }).click();
  await expect(page.getByText(message)).toBeVisible();
  await page.getByRole('button', { name: 'Retour' }).click();
  await page.getByRole('button', { name: 'Retour' }).click();
  await page.getByRole('button', { name: 'Ajouter la carcasse' }).click();
  return numero;
}

test("Gravité d'une anomalie — visible à la sélection, sur la carte et dans la synthèse avec la carcasse concernée", async ({
  page,
}) => {
  await connectWith(page, 'examinateur@example.fr');

  await page.getByRole('button', { name: 'Nouvelle fiche' }).first().click();
  await page.getByRole('button', { name: dayjs.utc().format('dddd DD MMMM') }).click();
  await page.getByRole('textbox', { name: 'Commune de prélèvement du gibier' }).fill('CHASS');
  await page.getByRole('button', { name: 'CHASSENARD' }).click();
  await page.getByRole('button', { name: 'Pierre Petit' }).click();
  await page.getByRole('button', { name: 'Continuer' }).first().click();

  const numeroDanger = await ajouterDaimAvecAnomalie(page, {
    site: 'Système respiratoire (trachée, poumons)',
    anomalie: 'Abcès',
    message: /DANGER : ne pas commercialiser, ne pas consommer/,
  });
  const numeroBenin = await ajouterDaimAvecAnomalie(page, {
    site: 'Externe',
    anomalie: 'Tiques',
    message: /Pas de danger mais utilisation de gants/,
  });

  // Chaque carte nomme son anomalie : plus besoin d'ouvrir les carcasses pour la retrouver.
  await expect(page.getByRole('button', { name: new RegExp(`N° ${numeroDanger} .*Abcès`) })).toBeVisible();
  await expect(page.getByRole('button', { name: new RegExp(`N° ${numeroBenin} .*Tiques`) })).toBeVisible();

  // La synthèse renvoie vers la carcasse concernée par chaque anomalie.
  await page.getByRole('button', { name: 'Continuer' }).click();
  const confirmDialog = page.getByRole('dialog', { name: 'Anomalies renseignées' });
  await expect(confirmDialog.getByText('Vous avez renseigné 2 anomalies')).toBeVisible();
  await expect(
    confirmDialog.getByText(new RegExp(`Carcasse concernée\\s*:\\s*Daim N°\\s*${numeroDanger}`))
  ).toBeVisible();
  await expect(
    confirmDialog.getByText(new RegExp(`Carcasse concernée\\s*:\\s*Daim N°\\s*${numeroBenin}`))
  ).toBeVisible();
});
