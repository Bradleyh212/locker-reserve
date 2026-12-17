import { test, expect } from "@playwright/test";
test.beforeEach(async ({ page }) => {
  await page.route("**/*", (route) => {
    const host = new URL(route.request().url()).hostname;
    return ["127.0.0.1", "localhost"].includes(host)
      ? route.continue()
      : route.abort();
  });
});
test("checkout preview persists across reload and blocks overlapping demo bookings", async ({
  page,
}) => {
  await page.goto("/");
  await expect(
    page.getByRole("button", { name: "Create an account" }),
  ).toBeDisabled();
  await page.getByRole("button", { name: "Log in" }).click();
  await expect(page).toHaveURL(/\/discover$/);
  await page.getByRole("button", { name: "Select University Centre" }).click();
  await page.getByRole("button", { name: "Choose a locker" }).click();
  await page.getByRole("button", { name: "Change date and time" }).click();
  await page.getByRole("button", { name: "4 hours", exact: true }).click();
  await page.getByRole("button", { name: "Show availability" }).click();
  await page
    .getByRole("button", { name: "L-104 at University Centre" })
    .click();
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await expect(page.getByText("$8.00 CAD")).toBeVisible();
  await page.getByRole("button", { name: "Confirm demo reservation" }).click();
  await expect(
    page.getByRole("heading", { name: "Demo reservation saved" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "View my reservations" }).click();
  await page.reload();
  await expect(page.getByText("L-104", { exact: true })).toBeVisible();
  await page.goto("/availability");
  await expect(page.getByText("3 AVAILABLE")).toBeVisible();
});
test("customer availability handles denied networks, retries, empty filters and real details", async ({
  page,
}) => {
  let calls = 0;
  await page.route("https://locker-api.invalid/**", (route) => {
    expect(route.request().method()).toBe("GET");
    expect(new URL(route.request().url()).pathname).toBe(
      "/public/lockers/availability",
    );
    expect(route.request().headers().accept).toBe("application/vnd.lockerreserve.availability.v2+json");
    expect(route.request().headers().authorization).toBeUndefined();
    return route.fulfill(
      ++calls === 1
        ? { status: 403 }
        : { json: { version: 2, lockers: [
          { id: "fixture", code: "L-42", location: "Fixture hall", available: true },
        ] } },
    );
  });
  await page.goto("/settings");
  await page.getByRole("button", { name: "Connected API" }).click();
  await page.getByRole("button", { name: "List", exact: true }).click();
  await expect(
    page.getByText("This network is outside the staging allowlist."),
  ).toBeVisible();
  await page.getByRole("button", { name: "Retry" }).click();
  await page.getByLabel("Search lockers").fill("nonexistent");
  await expect(page.getByText("No matching lockers")).toBeVisible();
  await page.getByLabel("Search lockers").fill("");
  await expect(page.getByText("1 AVAILABLE", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "L-42 at Fixture hall" }).click();
  await expect(page.getByText("Selected locker")).toBeVisible();
  await expect(page.getByRole("button", { name: "Continue", exact: true })).toBeDisabled();
});
test("legacy private fixture rows stay hidden and leave live availability unknown", async ({ page }) => {
  await page.route("https://locker-api.invalid/**", route => route.fulfill({ json: [
    { id: "internal", code: "STAGING-VERIFY-42", location: "Fixture hall" },
  ] }));
  await page.goto("/settings");
  await page.getByRole("button", { name: "Connected API" }).click();
  await page.getByRole("button", { name: "List", exact: true }).click();
  await expect(page.getByText("Availability unknown", { exact: true })).toBeVisible();
  await expect(page.getByText("0 AVAILABLE", { exact: true })).toHaveCount(0);
  await expect(page.getByText("STAGING-VERIFY-42")).toHaveCount(0);
});
test("checkout deep link requires a selection on a narrow phone", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await page.goto("/payment");
  await expect(
    page.getByRole("heading", { name: "Choose your locker" }),
  ).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBeTruthy();
});
test("map selection, drawer and saved lockers work without an account", async ({
  page,
}) => {
  const writes = [];
  page.on("request", (r) => {
    if (r.method() === "POST") writes.push(r.url());
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Log in" }).click();
  await page.getByRole("button", { name: "Select Morisset Library" }).click();
  await expect(
    page.getByRole("heading", { name: "Morisset Library" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Choose a locker" }).click();
  await expect(page.getByText("1 locker available", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "M-203 at Morisset Library" }).click();
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await page.getByRole("button", { name: "Save locker", exact: true }).click();
  await page.getByRole("button", { name: "Open navigation drawer" }).click();
  await page
    .getByTestId("navigation-sidebar")
    .getByRole("button", { name: "Saved lockers", exact: true })
    .click();
  await expect(page).toHaveURL(/\/saved$/);
  await page.reload();
  await expect(
    page.getByRole("heading", { name: "Saved lockers" }),
  ).toBeVisible();
  await expect(page.getByText("M-203", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Remove M-203 from saved lockers" }).click();
  await expect(
    page.getByText("No saved lockers yet"),
  ).toBeVisible();
  expect(
    writes.filter(
      (url) =>
        url.includes("/v1/") ||
        url.includes("/public/") ||
        url.includes("/auth/"),
    ),
  ).toEqual([]);
});

async function swipe(page, x, y, dx, dy = 0) {
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx, y + dy, { steps: 14 });
  await page.mouse.up();
}

test("map taps, panning and segmented dragging stay on the explorer", async ({
  page,
}) => {
  await page.goto("/discover");
  const pin = page.getByRole("button", { name: "Select University Centre" });
  const preview = page.getByRole("heading", {
    name: "University Centre",
    exact: true,
  });
  await expect(preview).toHaveCount(0);
  await pin.click();
  await expect(preview).toBeVisible();
  await swipe(page, 70, 220, 34, 25);
  await expect(preview).toBeVisible();
  await page.mouse.click(60, 210);
  await expect(preview).toHaveCount(0);
  await pin.click();
  await pin.click();
  await expect(preview).toHaveCount(0);
  await pin.click();
  const list = page.getByRole("button", { name: "List", exact: true });
  const map = page.getByRole("button", { name: "Map", exact: true });
  const box = await map.boundingBox();
  await swipe(page, box.x + box.width / 2, box.y + box.height / 2, box.width);
  await expect(list).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("campus-list")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Choose a locker" }),
  ).toHaveCount(0);
  await expect(page.getByLabel("Search lockers")).toBeVisible();
  await map.click();
  await expect(preview).toBeVisible();
  await expect(page).toHaveURL(/\/discover$/);
});
test("overlay drawer tracks the drag while the panned map stays still", async ({
  page,
}) => {
  await page.goto("/discover");
  const pin = page.getByRole("button", { name: "Select Morisset Library" });
  await pin.click();
  const beforePan = await pin.boundingBox();
  await swipe(page, 80, 235, 36);
  const afterPan = await pin.boundingBox();
  expect(afterPan.x).toBeGreaterThan(beforePan.x);
  const sidebar = page.getByTestId("navigation-sidebar");
  const content = page.getByTestId("explorer-content");
  const original = await content.boundingBox();
  const backdrop = page.getByTestId("drawer-backdrop");
  await expect(sidebar).toHaveCount(0);
  const { width, height } = page.viewportSize();
  await page.mouse.move(3, 310);
  await page.mouse.down();
  await page.mouse.move(145, 310, { steps: 12 });
  const partial = await sidebar.boundingBox();
  const first = partial.x + partial.width;
  expect(await content.boundingBox()).toEqual(original);
  const opacity = await backdrop.evaluate((el) =>
    Number(getComputedStyle(el).opacity),
  );
  expect(opacity).toBeGreaterThan(0);
  expect(opacity).toBeLessThan(1);
  expect(first).toBeGreaterThan(80);
  expect(first).toBeLessThan(160);
  await page.mouse.move(90, 310, { steps: 6 });
  expect((await sidebar.boundingBox()).x).toBeLessThan(partial.x - 30);
  await page.mouse.move(width * 0.75, 310, { steps: 12 });
  await page.mouse.up();
  await expect
    .poll(async () => (await sidebar.boundingBox()).x)
    .toBeCloseTo(0, 1);
  const bounds = await sidebar.boundingBox();
  expect(bounds.y).toBe(0);
  expect(bounds.height).toBe(height);
  expect(await content.boundingBox()).toEqual(original);
  await expect(backdrop).toHaveCSS("opacity", "1");
  await expect(backdrop).toHaveCSS("backdrop-filter", "blur(16px)");
  const settings = await sidebar
    .getByRole("button", { name: "Settings", exact: true })
    .boundingBox();
  const account = await sidebar
    .getByRole("button", { name: "Account", exact: true })
    .boundingBox();
  const signOut = await sidebar
    .getByRole("button", { name: "Sign out", exact: true })
    .boundingBox();
  expect(settings.y + settings.height).toBeCloseTo(account.y, 0);
  expect(account.y + account.height).toBeCloseTo(signOut.y, 0);
  expect(signOut.y + signOut.height).toBeGreaterThan(height - 30);
  expect(signOut.y + signOut.height).toBeLessThanOrEqual(height);
  await expect(
    page.getByRole("button", { name: "Close navigation drawer" }),
  ).toHaveCount(0);
  await swipe(
    page,
    bounds.width - 20,
    settings.y + settings.height / 2,
    -width * 0.65,
  );
  await expect(page).toHaveURL(/\/discover$/);
  await expect(sidebar).toHaveCount(0);
  await expect(backdrop).toHaveCount(0);
  expect(await pin.boundingBox()).toEqual(afterPan);
  await expect(
    page.getByRole("heading", { name: "Morisset Library" }),
  ).toBeVisible();
});

test("the map remains visible through the body of the white drawer", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/discover");
  await page.getByRole("button", { name: "Open navigation drawer" }).click();
  const sidebar = page.getByTestId("navigation-sidebar");
  await expect(page.getByTestId("drawer-backdrop")).toHaveCSS("opacity", "1");
  const bounds = await sidebar.boundingBox();
  const clip = {
    x: Math.floor(bounds.width * 0.38),
    y: Math.floor(bounds.height * 0.55),
    width: 60,
    height: 60,
  };
  const withMap = await page.screenshot({ clip });
  await page.getByTestId("explorer-content").evaluate((el) => {
    el.style.visibility = "hidden";
  });
  expect((await page.screenshot({ clip })).equals(withMap)).toBe(false);
});

test("sidebar dismissal preserves List mode and guest account access", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/discover");
  const list = page.getByRole("button", { name: "List", exact: true });
  await list.click();
  const open = page.getByRole("button", { name: "Open navigation drawer" });
  const sidebar = page.getByTestId("navigation-sidebar");
  await open.click();
  await expect(sidebar).toBeVisible();
  await page.mouse.click(page.viewportSize().width - 10, 350);
  await expect(sidebar).toHaveCount(0);
  await expect(list).toHaveAttribute("aria-pressed", "true");
  await open.click();
  await sidebar.getByRole("button", { name: "Change university" }).click();
  await sidebar
    .getByRole("button", { name: "University of Ottawa", exact: true })
    .click();
  await expect(sidebar).toHaveCount(0);
  await expect(list).toHaveAttribute("aria-pressed", "true");
  await expect(page).toHaveURL(/\/discover$/);
  await open.click();
  await sidebar.getByRole("button", { name: "Account", exact: true }).click();
  await expect(sidebar.getByText("You’re browsing as a guest.")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(sidebar).toHaveCount(0);
  await expect(list).toHaveAttribute("aria-pressed", "true");
  await expect(page).toHaveURL(/\/discover$/);
});

test("returning from drawer settings restores the explorer and its selection", async ({
  page,
}) => {
  await page.goto("/discover");
  await page.getByRole("button", { name: "Select STEM Complex" }).click();
  const menu = page.getByRole("button", { name: "Open navigation drawer" });
  await menu.click();
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await expect(page).toHaveURL(/\/settings$/);
  await menu.click();
  await page
    .getByRole("button", { name: "Explore campus", exact: true })
    .click();
  await expect(page).toHaveURL(/\/discover$/);
  await expect(
    page.getByRole("heading", { name: "STEM Complex" }),
  ).toBeVisible();
});

test("an active slide keeps its position through a countdown tick and a partial release sends nothing", async ({ page }) => {
  const unlockPosts = [];
  const svgWarnings = [];
  page.on("request", request => {
    if (request.method() === "POST" && new URL(request.url()).pathname.endsWith("/unlock-requests"))
      unlockPosts.push(request.url());
  });
  page.on("console", message => {
    if (message.text().includes("Invalid DOM property") && message.text().includes("transform-origin"))
      svgWarnings.push(message.text());
  });
  await page.addInitScript(() => localStorage.setItem("lockerreserve.demo.bookings.v1", JSON.stringify([{
    id: "preview-slider", start: Date.now() - 30000, hours: 1,
    locker: { id: "uc-104", code: "L-104", location: "University Centre" },
  }])));
  await page.goto("/my-locker?id=preview-slider");
  const thumb = page.getByRole("button", { name: "Slide to unlock" });
  await expect(thumb).toBeVisible();
  const origin = await thumb.boundingBox();
  const track = await thumb.locator("..").boundingBox();
  const x = origin.x + origin.width / 2;
  const y = origin.y + origin.height / 2;
  const travel = track.width - origin.width - 8;

  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + travel / 2, y, { steps: 8 });
  await expect.poll(async () => Math.round((await thumb.boundingBox()).x - origin.x))
    .toBeGreaterThan(travel / 3);
  await page.waitForTimeout(1100);
  expect((await thumb.boundingBox()).x - origin.x).toBeGreaterThan(travel / 3);
  await page.mouse.up();
  await expect(page.getByText("Demo unlock simulated successfully.")).toHaveCount(0);
  expect(unlockPosts).toEqual([]);
  await expect.poll(async () => Math.round((await thumb.boundingBox()).x - origin.x)).toBe(0);

  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + travel, y, { steps: 12 });
  await page.mouse.up();
  await expect(page.getByText("Demo unlock simulated successfully.")).toBeVisible();
  expect(unlockPosts).toEqual([]);
  expect(svgWarnings).toEqual([]);
});

test("a URL cannot create a Siri review or pick its reservation", async ({ page }) => {
  const commands = [];
  page.on("request", request => {
    if (request.url().includes("/unlock-requests")) commands.push(request.method());
  });
  await page.goto("/my-locker?review=1&live=1&id=preview-slider");
  await expect(page.getByText("Start a new request with Siri on a configured iPhone.")).toBeVisible();
  await expect(page.getByRole("button", { name: /confirm unlock|slide to unlock/i })).toHaveCount(0);
  expect(commands).toEqual([]);
});
