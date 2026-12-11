import { expect, test } from "@playwright/test";

const closedLogo = /\/logo-welcome-startup(?:\.[a-f0-9]+)?\.png(?:\?|$)/;

test("waits for the closed logo layer before starting the welcome sequence", async ({ page }) => {
  const requested = Promise.withResolvers();
  const release = Promise.withResolvers();
  await page.route(closedLogo, async (route) => {
    requested.resolve();
    await release.promise;
    await route.continue();
  });

  try {
    await page.goto("/", { waitUntil: "domcontentloaded" });
    await requested.promise;
    await expect(page.getByTestId("welcome-logo")).toHaveCSS("opacity", "0");
    await expect(page.getByRole("button", { name: "Log in" })).toBeDisabled();
  } finally {
    release.resolve();
  }

  await expect(page.getByTestId("welcome-logo")).toHaveCSS("opacity", "1");
  await expect(page.getByRole("button", { name: "Log in" })).toBeEnabled();
});

test("can enter discovery when a logo layer fails to load", async ({ page }) => {
  await page.route(closedLogo, (route) => route.abort());
  await page.goto("/");
  await page.getByRole("button", { name: "Log in" }).click();
  await expect(page).toHaveURL(/\/discover$/);
});
