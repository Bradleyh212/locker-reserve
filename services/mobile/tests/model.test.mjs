import test from "node:test";
import assert from "node:assert/strict";
import { physicalId, stagingBase } from "../src/live-hold-contract.ts";
import {
  availabilityUrl,
  readAvailability,
  firstStart,
  available,
  catalog,
  hour,
  overlaps,
  restoreBookings,
  validSlot,
} from "../src/model.ts";
const slot = { start: Date.UTC(2030, 0, 3, 10), hours: 2 };
test("availability includes the API prefix and exact UTC interval", () => {
  const u = new URL(availabilityUrl("https://api.example.test/api/", slot));
  assert.equal(u.pathname, "/api/public/lockers/availability");
  assert.equal(u.searchParams.get("startTime"), "2030-01-03T10:00:00.000Z");
  assert.equal(u.searchParams.get("endTime"), "2030-01-03T12:00:00.000Z");
});
test("configuration rejects credentials and insecure remote URLs", () => {
  for (const base of [
    "",
    "http://example.test",
    "https://name:pw@example.test",
    "https://example.test/?key=a",
    "file:///demo",
  ])
    assert.throws(() => availabilityUrl(base, slot));
  assert.ok(availabilityUrl("http://127.0.0.1:3001", slot));
});
test("public adapter uses only GET, accepts empty inventory and drops extra fields", async () => {
  const signal = new AbortController().signal;
  const request = async (_, init) => {
    assert.deepEqual(init, { method: "GET", credentials: "omit", headers: { Accept: "application/vnd.lockerreserve.availability.v2+json" }, redirect: "error", signal });
    return Response.json([{ ...catalog[0], internal: "omit" }]);
  };
  assert.deepEqual(
    await readAvailability("https://example.test", slot, signal, request),
    { rows: [{ ...catalog[0], available: true }], complete: false },
  );
  assert.deepEqual(
    await readAvailability("https://example.test", slot, signal, async () =>
      Response.json([]),
    ),
    { rows: [], complete: false },
  );
});
test("denial and malformed responses never become demo inventory", async () => {
  for (const response of [
    new Response("", { status: 403 }),
    Response.json([{}]),
    Response.json({ data: [] }),
  ])
    await assert.rejects(
      readAvailability(
        "https://example.test",
        slot,
        new AbortController().signal,
        async () => response,
      ),
    );
});
test("demo reservations prevent overlap and allow adjoining periods", () => {
  const b = { ...slot, id: "preview-x", locker: catalog[0] };
  assert.ok(!available(slot, [b]).includes(catalog[0]));
  assert.equal(
    overlaps(slot, { start: slot.start + 2 * hour, hours: 1 }),
    false,
  );
  assert.deepEqual(restoreBookings(JSON.stringify([b])), [b]);
  assert.deepEqual(restoreBookings(null), []);
  assert.throws(() => restoreBookings("[{}]"));
});
test("rejects past and unsupported slots; default begins in the future", () => {
  assert.ok(firstStart(slot.start) > slot.start);
  assert.equal(validSlot(slot, slot.start), false);
  assert.equal(validSlot({ ...slot, hours: -1 }, 0), false);
});

test("legacy availability retains fixture privacy and v2 uses the authorized server inventory", async () => {
  const prototype = { ...catalog[0], id: physicalId, code: "STAGING-VERIFY", displayName: "L-001" };
  const invite = "A".repeat(43);
  const signal = new AbortController().signal;
  const legacy = await readAvailability(stagingBase, slot, signal, async () =>
    Response.json([catalog[0], prototype, { ...catalog[1], code: "VERIFY-1" }]));
  assert.deepEqual(legacy.rows, [{ ...catalog[0], available: true }]);
  const scoped = await readAvailability(stagingBase, slot, signal, async (_, init) => {
    assert.equal(init.headers.Authorization, `LockerPrototype ${invite}`);
    assert.equal(init.redirect, "error");
    return Response.json({ version: 2, lockers: [{ ...prototype, available: true }], prototypeVisibilityMs: 5000 });
  }, invite);
  assert.equal(scoped.rows[0].id, physicalId);
  assert.equal(scoped.prototypeVisibilityMs, 5000);
  await readAvailability("https://example.invalid", slot, signal, async (_, init) => {
    assert.equal(init.headers.Authorization, undefined);
    return Response.json([]);
  }, invite);
});

test("shared availability requires a verified overlapping receipt for an owned hold", async () => {
  const { availabilityState, ownedPendingHold, lockerDisplayCode } = await import("../src/model.ts");
  const slot = { start: Date.parse("2030-01-01T10:00:00Z"), hours: 1 };
  const receipt = {
    lockerId: "prototype", status: "HOLD", serverNow: "2030-01-01T09:00:00Z",
    expiresAt: "2030-01-01T09:10:00Z", startTime: "2030-01-01T10:30:00Z", endTime: "2030-01-01T11:30:00Z",
  };
  const locker = { id: "prototype", code: "internal", displayName: "L-001", available: false };
  assert.equal(lockerDisplayCode(locker), "L-001");
  assert.equal(lockerDisplayCode({ ...locker, displayName: null }), "internal");
  assert.equal(availabilityState(locker.id, [locker], false), "unknown");
  assert.equal(availabilityState(locker.id, [locker], true), "unavailable");
  assert.equal(availabilityState(locker.id, [{ ...locker, available: true }], true), "available");
  assert.equal(ownedPendingHold(receipt, slot, 0, 599999), true);
  assert.equal(availabilityState(locker.id, [locker], true, receipt), "owned");
  assert.equal(ownedPendingHold(receipt, slot, 0, 600000), false);
  assert.equal(ownedPendingHold({ ...receipt, status: "CONFIRMED" }, slot, 0, 10), false);
  assert.equal(ownedPendingHold(receipt, { ...slot, start: Date.parse(receipt.endTime) }, 0, 10), false);
});

test("empty and mixed inventory require the versioned capability", async () => {
  const read = data => readAvailability("https://example.test", slot, new AbortController().signal,
    async () => Response.json(data));
  const { availabilityState } = await import("../src/model.ts");
  assert.equal(availabilityState("omitted", (await read([])).rows, true), "unknown");
  assert.deepEqual(await read({ version: 2, lockers: [] }), { rows: [], complete: true });
  const row = { ...catalog[0], available: false };
  assert.deepEqual((await read({ version: 2, lockers: [row] })).rows, [row]);
  await assert.rejects(read({ version: 3, lockers: [] }));
  await assert.rejects(read({ version: 2, lockers: [catalog[0]] }));
});
