import { test, expect } from '../../utils/test';
import dayjs from 'dayjs';
import 'dayjs/locale/fr';
import utc from 'dayjs/plugin/utc';
dayjs.extend(utc);
dayjs.locale('fr');
import { resetDb } from '../../scripts/reset-db';
import { connectWith } from '../../utils/connect-with';
import { dateApprobationDuJour } from '../../utils/date-approbation';
import {
  openVenteDon,
  allerAEtape,
  choisirStockage,
  choisirTransport,
  enregistrerVenteDon,
  selectDestinataire,
} from '../../utils/vente-don';

test.use({
  viewport: { width: 350, height: 667 },
  hasTouch: true,
  isMobile: true,
  launchOptions: { slowMo: 100 },
});

test.beforeAll(async () => {
  await resetDb('EXAMINATEUR_INITIAL');
});

// `nextIsMe` branch of examinateur-select-next.tsx: the user picks themselves as PD; after
// Transmettre, the form transitions inline to the PD dispatch view — no
// "Votre fiche a été transmise" page. Distinct from spec #08 which covers `nextIsMyAssociation`.
test('Examinateur picks themselves as PD — inline transition to dispatch view', async ({ page }) => {
  // `examinateur@example.fr` (Marie Martin) is a CHASSEUR with CFEI formation. The API
  // unconditionally unshifts the current user into `detenteursInitiaux` for chasseurs, so
  // her own pill ("Marie Martin") appears in the destinataire selector.
  await connectWith(page, 'examinateur@example.fr');
  await expect(page).toHaveURL('http://localhost:3290/app/chasseur');

  await page.getByRole('button', { name: 'Nouvelle fiche' }).first().click();
  await page.getByRole('button', { name: dayjs.utc().format('dddd DD MMMM') }).click();
  await page.getByRole('textbox', { name: 'Commune de prélèvement du gibier' }).fill('CHASS');
  await page.getByRole('button', { name: 'CHASSENARD' }).click();

  // Pick MYSELF as PD. This is what triggers the `nextIsMe` branch.
  await page.getByRole('button', { name: 'Marie Martin' }).click();
  await page.getByRole('button', { name: 'Continuer' }).first().click();

  // Bloc 2 — une carcasse.
  await page.getByRole('button', { name: 'Ajouter une carcasse' }).click();
  await page.getByLabel('Espèce (grand et petit gibier)').selectOption('Daim');
  await page.getByRole('button', { name: /^MM-\d{3}-\d{3}$/ }).click();
  await page.getByRole('button', { name: 'Ajouter la carcasse' }).click();
  await page.getByRole('button', { name: 'Continuer' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Continuer' }).click();

  // Heures.
  await page
    .getByRole('textbox', { name: 'Heure du prélèvement de la première carcasse' })
    .fill(dayjs().startOf('day').add(1, 'hour').format('HH:mm'));
  await page.getByRole('textbox', { name: 'Heure du prélèvement de la première carcasse' }).blur();
  await page
    .getByRole('textbox', { name: 'Heure d’éviscération de la dernière carcasse' })
    .fill(dayjs().startOf('day').add(2, 'hour').format('HH:mm'));
  await page.getByRole('textbox', { name: 'Heure d’éviscération de la dernière carcasse' }).blur();

  // Validation.
  await page.getByRole('button', { name: dateApprobationDuJour() }).click();
  await page.getByText('Je, Martin Marie, certifie qu').click();

  await page.getByRole('button', { name: 'Transmettre', exact: true }).click();

  // Self-handoff: the form transitions INLINE to the PD « vente / don » view — no
  // "Votre fiche a été transmise" page.
  await expect(page.getByRole('heading', { name: 'Destinataires' })).toBeVisible({ timeout: 15000 });
  await expect(page.getByText(/Votre fiche a été transmise/i).first()).toBeHidden();

  // Complete the dispatch to confirm the full PD flow works post-self-handoff.
  await openVenteDon(page);
  await selectDestinataire(page, 'ETG 1 - 75000 Paris');

  await allerAEtape(page, 'Stockage');
  await choisirStockage(page, 'aucun');
  await allerAEtape(page, 'Transport');
  await choisirTransport(page, 'moi');
  await enregistrerVenteDon(page);

  const transmettre = page.getByRole('button', { name: 'Transmettre', exact: true });
  await transmettre.scrollIntoViewIfNeeded();
  await transmettre.click();
  await expect(page.getByText(/ETG 1 a été notifié/i)).toBeVisible({ timeout: 10000 });
});
