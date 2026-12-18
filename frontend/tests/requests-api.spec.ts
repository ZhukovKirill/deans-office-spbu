import { test, expect } from "./test";

test("student submissions persist without approval or certificate issuance", async ({ page }) => {
  const password = process.env.DEMO_PASSWORD1;
  if (!password) throw new Error("Set DEMO_PASSWORD1");
  await page.goto("/login?role=student");
  await page.getByLabel("Электронная почта").fill("student1@demo.invalid");
  await page.getByLabel("Пароль", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Войти", exact: true }).click();
  await expect(page).toHaveURL("/student");
  await page.goto("/student/requests?view=create");
  await expect(page.locator("#request-kind option")).toHaveCount(13);
  await expect(page.locator('#request-kind option[value*="certificate"]')).toHaveCount(0);
  await page.getByLabel("Вид заявки").selectOption("dormitory");
  await page.getByLabel("Причина", { exact: true }).fill("Тестовое обращение");
  await page.getByRole("button", { name: "Проверить" }).click();
  await page.getByRole("button", { name: "Отправить заявку" }).click();
  await expect(page.getByRole("heading", { name: "Заявка отправлена" })).toBeVisible();
  const id = new URL(page.url()).searchParams.get("requestId");
  expect(id).toBeTruthy();
  await page.reload();
  const history = page.getByRole("region", { name: "История заявки" });
  await expect(history.locator("li")).toHaveCount(1);
  await expect(history).toContainText("Подана");
  await page.goto("/student/requests");
  await expect(page.locator(`a[href*="${id}"]`)).toBeVisible();
});
