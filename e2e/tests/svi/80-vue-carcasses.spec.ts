import { test, expect } from '../../utils/test';
import { resetDb } from '../../scripts/reset-db';
import { connectWith } from '../../utils/connect-with';

test.use({ launchOptions: { slowMo: 100 } });

test.beforeEach(async () => {
  await resetDb('SVI');
});

test('80 - Vue /app/svi/carcasses agrégée', async ({ page }) => {
  await connectWith(page, 'svi@example.fr');
  await expect(page).toHaveURL(/\/app\/svi/);

  await page.goto('http://localhost:3290/app/svi/carcasses');
  await expect(page).toHaveURL(/\/app\/svi\/carcasses/);

  // Les 4 carcasses de la seed doivent figurer
  await expect(page.getByText(/MM-001-001/).first()).toBeVisible({ timeout: 10000 });
  await expect(page.getByText(/MM-001-002/).first()).toBeVisible();
  await expect(page.getByText(/MM-001-003/).first()).toBeVisible();
  await expect(page.getByText(/MM-001-004/).first()).toBeVisible();
});

test('80 - Recherche par n° de bon de réception dans /app/svi/carcasses', async ({ page }) => {
  await connectWith(page, 'svi@example.fr');
  await expect(page).toHaveURL(/\/app\/svi/);

  await page.goto('http://localhost:3290/app/svi/carcasses');
  await expect(page.getByText(/MM-001-001/).first()).toBeVisible({ timeout: 10000 });

  // Le n° de bon de réception saisi par l'ETG (seed : MM-001-003) est affiché dans sa colonne
  await expect(page.getByRole('cell', { name: 'N° bon de réception', exact: true })).toBeVisible();
  await expect(page.getByRole('cell', { name: 'BR-2026-042', exact: true })).toBeVisible();

  await page.getByPlaceholder('Rechercher un marquage ou un n° de bon de réception...').fill('br-2026-042');

  await expect(page.getByText(/MM-001-003/).first()).toBeVisible();
  await expect(page.getByText(/MM-001-001/)).toHaveCount(0);
  await expect(page.getByText(/MM-001-002/)).toHaveCount(0);
  await expect(page.getByText(/MM-001-004/)).toHaveCount(0);
});

test('80 - Filtre par n° de bon de réception dans la sidebar de /app/svi/carcasses', async ({ page }) => {
  await connectWith(page, 'svi@example.fr');
  await expect(page).toHaveURL(/\/app\/svi/);

  await page.goto('http://localhost:3290/app/svi/carcasses');
  await expect(page.getByText(/MM-001-001/).first()).toBeVisible({ timeout: 10000 });

  await page.getByRole('button', { name: 'N° bon de réception' }).click();
  // les deux n° saisis par l'ETG (seed : MM-001-002 et MM-001-003) sont proposés
  await expect(page.getByRole('checkbox', { name: 'BR-2026-007' })).toBeVisible();
  await expect(page.getByRole('checkbox', { name: 'BR-2026-042' })).toBeVisible();

  await page.getByRole('searchbox', { name: 'Rechercher un n° de bon de réception' }).fill('042');
  await expect(page.getByRole('checkbox', { name: 'BR-2026-007' })).toHaveCount(0);

  await page.getByRole('checkbox', { name: 'BR-2026-042' }).check();

  await expect(page.getByText(/MM-001-003/).first()).toBeVisible();
  await expect(page.getByText(/MM-001-001/)).toHaveCount(0);
  await expect(page.getByText(/MM-001-002/)).toHaveCount(0);
  await expect(page.getByText(/MM-001-004/)).toHaveCount(0);

  // un n° coché reste proposé même quand la recherche ne le trouve plus, et on peut en cocher un second
  await page.getByRole('searchbox', { name: 'Rechercher un n° de bon de réception' }).fill('007');
  await expect(page.getByRole('checkbox', { name: 'BR-2026-042' })).toBeChecked();
  await page.getByRole('checkbox', { name: 'BR-2026-007' }).check();

  await expect(page.getByText(/MM-001-002/).first()).toBeVisible();
  await expect(page.getByText(/MM-001-003/).first()).toBeVisible();
  await expect(page.getByText(/MM-001-001/)).toHaveCount(0);
  await expect(page.getByText(/MM-001-004/)).toHaveCount(0);

  // le filtre est gardé après un rechargement de la page
  await page.reload();
  await expect(page.getByText(/MM-001-003/).first()).toBeVisible({ timeout: 10000 });
  await expect(page.getByText(/MM-001-002/).first()).toBeVisible();
  await expect(page.getByText(/MM-001-001/)).toHaveCount(0);
  await expect(page.getByText(/MM-001-004/)).toHaveCount(0);

  await page.getByRole('button', { name: 'Réinitialiser', exact: true }).click();
  await expect(page.getByText(/MM-001-001/).first()).toBeVisible();
  await expect(page.getByText(/MM-001-004/).first()).toBeVisible();
});
