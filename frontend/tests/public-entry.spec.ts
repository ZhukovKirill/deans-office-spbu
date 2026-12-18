import { test, expect } from "./test";

const internalNotice = /прототип|демонстрационн|изменения.*видны всем/i;

for (const account of [
  { login: "student1@demo.invalid", password: "DEMO_PASSWORD1", name: "Алексей Примеров", area: "student", card: "студент" },
  { login: "student2@demo.invalid", password: "DEMO_PASSWORD2", name: "Мария Образцова", area: "student", card: "студент" },
  { login: "staff@demo.invalid", password: "DEMO_STAFF_PASSWORD", name: "", area: "staff", card: "преподаватель" },
] as const) {
  test(`welcome to real personal home: ${account.login}`, async ({ page }) => {
    const password = process.env[account.password];
    if (!password) throw new Error(`Set ${account.password}`);
    await page.goto("/");
    await expect(page.getByText(internalNotice)).toHaveCount(0);
    await page.getByRole("link", { name: `Войти как ${account.card}` }).click();
    await expect(page).toHaveURL("/login?role=" + account.area);
    await expect(page.getByText(internalNotice)).toHaveCount(0);
    const email = page.getByLabel("Электронная почта");
    const passwordField = page.getByLabel("Пароль", { exact: true });
    await expect(email).toHaveValue("");
    await expect(passwordField).toHaveValue("");
    await email.fill(account.login);
    await passwordField.fill(password);
    await page.getByRole("button", { name: "Войти", exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/${account.area}$`));
    if (account.name) {
      await expect(page.getByRole("heading", { name: `Здравствуйте, ${account.name}` })).toBeVisible();
      await expect(page.getByText("Демонстрационные данные:", { exact: false })).toHaveCount(0);
    } else {
      await expect(page.getByText("Кабинет преподавателя", { exact: true })).toBeVisible();
    }
    await page.reload();
    await expect(page).toHaveURL(new RegExp(`/${account.area}$`));
    await expect(page.getByText(internalNotice)).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Меню профиля" })).toBeVisible();
    await page.getByRole("button", { name: "Меню профиля" }).click();
    await page.getByRole("button", { name: "Выйти", exact: true }).filter({ visible: true }).click();
    await expect(page).toHaveURL(/\/login$/);
    expect((await page.request.get("/api/identity/session")).status()).toBe(401);
    await page.goto(`/${account.area}`);
    await expect(page).toHaveURL(/\/login/);
  });
}

for (const width of [360, 1280]) {
  test(`old applicant link returns to the two available roles at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/applicants");
    await expect(page).toHaveURL("/");
    await expect(page.locator(".role-card")).toHaveCount(2);
    await expect(page.getByText(/поступающ/i)).toHaveCount(0);
  });
}
