import { test, expect } from './test';
import { mockRequests } from './requests-http';
import { requestTypes } from '../src/modules/requests/catalog';

test.beforeEach(async ({ page }) => {
  await page.route('**/api/identity/session', route => route.fulfill({ json: { userId: 'catalog-student', studentId: 'catalog-student', universityId: 'demo', displayName: 'Студент', roles: ['Student'], areas: ['student'], permissions: [] } }));
  await mockRequests(page);
});

test('catalog explains every request and shows fields appropriate to its form', async ({ page }) => {
  await page.goto('/student/requests?view=create');
  for (const type of requestTypes) {
    await page.getByLabel('Вид заявки').selectOption(type.kind);
    const info = page.getByRole('complementary', { name: 'О выбранной заявке' });
    await expect(info).toContainText(type.description);
    await expect(info).toContainText(type.format);
    await expect(page.getByLabel('Место предъявления')).toHaveCount(0);
    await expect(page.getByLabel('Причина', { exact: true })).toBeVisible();
    await expect(page.getByLabel('Начало периода')).toHaveCount(type.fields === 'period' ? 1 : 0);
  }
});

test('help is available on hover, keyboard focus and touch click', async ({ page }) => {
  await page.goto('/student/requests?view=create');
  await page.getByRole('button', { name: 'Каталог заявок', exact: true }).click();
  const help = page.getByRole('button', { name: 'О заявке «Предоставление академического отпуска»', exact: true });
  const tooltip = page.locator('#help-academic_leave');
  await help.hover(); await expect(tooltip).toBeVisible();
  await page.mouse.move(0, 0); await help.focus(); await expect(tooltip).toBeVisible();
  await help.click(); await expect(help).toHaveAttribute('aria-expanded', 'true');
  await page.keyboard.press('Escape'); await expect(help).toHaveAttribute('aria-expanded', 'false'); await expect(tooltip).toBeHidden();
});

test('search and reset without an approval queue', async ({ page }) => {
  await page.goto('/student/requests');
  await expect(page.locator('.request-register-row')).toHaveCount(1);
  await expect(page.locator('.request-register-row')).toContainText('Подана');
  await page.getByLabel('Поиск заявок').fill('несуществующая справка');
  await expect(page.getByRole('heading', { name: 'Ничего не найдено' })).toBeVisible();
  await page.getByRole('button', { name: 'Сбросить поиск' }).click();
  await expect(page.locator('.request-register-row')).toHaveCount(1);
});

test('catalog and request form fit portal widths and save visual references', async ({ page }) => {
  for (const width of [360, 390, 768, 1024, 1280, 1440]) {
    await page.setViewportSize({ width, height: 1000 });
    await page.goto('/student/requests?view=create');
    await expect(page.getByLabel('Причина', { exact: true })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy();
    if (width === 360 || width === 1440) await page.screenshot({ path: `../artifacts/requests-catalog-${width}.png`, fullPage: true });
  }
});

test('retired request types remain readable without offering a new application', async ({ page }) => {
  const item = {
    id: 'old-request', number: '777', title: 'Справка об обучении', status: 'completed',
    submittedAt: '2026-10-12T10:00:00Z', input: { kind: 'certificate', place: 'Для архива', copies: 1 },
    version: 1, history: [],
  };
  await page.route('**/api/requests/student', route => route.fulfill({ json: [item] }));
  await page.route('**/api/requests/student/old-request', route => route.fulfill({ json: item }));
  await page.goto('/student/requests');
  const archive = page.locator('.request-register-group').filter({ hasText: 'Архив' });
  await archive.getByRole('link', { name: item.title }).click();
  await expect(page.getByText('Для архива')).toBeVisible();
  await expect(page.getByText('Этот вид заявки больше недоступен.')).toBeVisible();
  await expect(page.getByText('Предоставление академического отпуска')).toHaveCount(0);
});
