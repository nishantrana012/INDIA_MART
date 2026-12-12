import { expect, test } from "@playwright/test";

test("register, import whatsapp preview with confirmation, generate visits, and draft/approve message", async ({
  page,
}) => {
  const uniqueEmail = `e2e_${Date.now()}@example.com`;
  await page.goto("/login");

  await page.getByRole("button", { name: /create account/i }).click();
  await page.locator('input[placeholder="Priya Sharma"]').fill("Riya Sen");
  await page.locator('input[type="email"]').fill(uniqueEmail);
  await page.locator('input[type="password"]').fill("strongpassword123");
  await page.locator('input[placeholder*="Hinjewadi"]').fill("Hinjewadi Phase 1, Pune");
  await page.locator("#dpdp-consent").check();
  await page.getByRole("button", { name: /create isolated workspace/i }).click();

  await expect(page).toHaveURL(/\/$/, { timeout: 15000 });
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible({ timeout: 15000 });

  await page.getByRole("link", { name: /Property Listings/i }).first().click();
  await expect(page).toHaveURL(/\/listings$/);
  await page.getByRole("button", { name: /paste whatsapp/i }).click();
  await page
    .locator("textarea")
    .first()
    .fill("2BHK in Baner, 25k rent, deposit 75000, token 5000 today");
  await page.getByRole("button", { name: /extract & preview fields/i }).click();

  await expect(page.getByText(/confirm parsed fields/i)).toBeVisible({ timeout: 15000 });
  await page.getByRole("button", { name: /confirm & save listing/i }).click();
  await expect(page.getByText(/Baner/i).first()).toBeVisible({ timeout: 15000 });

  await page.getByRole("link", { name: /Weekend Visit Planner/i }).first().click();
  await expect(page).toHaveURL(/\/visits$/);
  await page.getByRole("button", { name: /regenerate itinerary/i }).click();
  await expect(page.getByText(/Saturday/i).first()).toBeVisible({ timeout: 15000 });

  await page.getByRole("link", { name: /AI Chat Assistant/i }).first().click();
  await expect(page).toHaveURL(/\/chat$/);
  const chatInput = page.locator('input[placeholder*="Ask FlatHunt"]');
  await chatInput.fill("Broker wants ₹5,000 token today");
  await page.getByRole("button", { name: /send/i }).click();
  await expect(page.getByText(/VERIFICATION/i).first()).toBeVisible({ timeout: 25000 });

  await page.getByRole("link", { name: /AI Analysis/i }).first().click();
  await expect(page).toHaveURL(/\/analysis$/);
  await expect(page.getByText(/Approval Gate/i).first()).toBeVisible({ timeout: 10000 });
  const rejectBtn = page.getByRole("button", { name: /block/i }).first();
  await expect(rejectBtn).toBeVisible({ timeout: 10000 });
  await rejectBtn.click();
  await expect(page.getByText(/Recorded decision/i)).toBeVisible({ timeout: 10000 });
});
