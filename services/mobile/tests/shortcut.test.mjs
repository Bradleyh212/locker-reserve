import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import withLockerShortcuts from "../plugins/withLockerShortcuts.js";
import { createReview, findShortcutReservation } from "../src/shortcut-review.ts";
import { physicalId, mobileBase } from "../src/live-hold-contract.ts";
import { canUnlock, requestOnce } from "../src/live-access-contract.ts";

const startTime = "2032-01-01T12:00:00Z";
const endTime = "2032-01-01T13:00:00Z";
const draft = { terms: { lockerId: physicalId, startTime, endTime } };
const active = { ...draft.terms, id: "a", serverNow: startTime, status: "CONFIRMED",
  paymentState: "SUCCEEDED", hasPayment: true, reconciliationRequired: false };
const empty = { entries: [], incomplete: false };
const archive = { entries: [{ id: "a", draft }], incomplete: false };
const current = () => true;

test("plugin registers iOS-only source and Face ID purpose, keeping an existing purpose", async () => {
  const read = path => readFileSync(new URL(path, import.meta.url), "utf8");
  assert.ok(JSON.parse(read("../app.json")).expo.plugins.includes("./plugins/withLockerShortcuts"));
  const { mods } = withLockerShortcuts({ name: "LockerReserve", slug: "test" });
  assert.equal(mods.android, undefined);
  assert.equal(typeof mods.ios.xcodeproj, "function");
  for (const purpose of [undefined, "Existing reason"]) {
    const { modResults } = await mods.ios.infoPlist({
      modRequest: {}, modResults: { NSFaceIDUsageDescription: purpose },
    });
    assert.ok(modResults.NSFaceIDUsageDescription);
    if (purpose) assert.equal(modResults.NSFaceIDUsageDescription, purpose);
  }
  const swift = read("../plugins/LockerShortcuts.swift");
  assert.match(swift, /AppShortcutsProvider/);
  assert.ok(swift.includes("Unlock my locker with \\(.applicationName)"));
  assert.match(swift, /requiresLocalDeviceAuthentication/);
  assert.match(swift, /evaluatePolicy\(\.deviceOwnerAuthentication[\s\S]+LockerShortcutRequest.begin\(\)/);
  assert.doesNotMatch(swift, /URLSession|UserDefaults|Keychain|unlock-requests/);
});

test("selects an active verified receipt, including archived access behind a future booking", async () => {
  assert.equal(await findShortcutReservation(draft, empty, async () => active, current), "a");
  const future = { terms: { ...draft.terms, startTime: endTime, endTime: "2032-01-01T14:00:00Z" } };
  const recover = async d => d === draft ? active : { ...active, ...future.terms, id: "b" };
  assert.equal(await findShortcutReservation(future, archive, recover, current), "a");
  for (const change of [{ status: "HOLD" }, { paymentState: "UNPAID" }, { hasPayment: false },
    { reconciliationRequired: true }, { serverNow: endTime }, { startTime: endTime }]) {
    assert.equal(await findShortcutReservation(draft, empty, async () => ({ ...active, ...change }), current), undefined);
  }
});

test("no guessing on missing, mismatched, incomplete, ambiguous or interrupted recovery", async () => {
  const resolve = (history, recover) => findShortcutReservation(null, history, recover, current);
  assert.equal(await resolve(empty, assert.fail), undefined);
  await assert.rejects(resolve({ ...archive, incomplete: true }, assert.fail));
  for (const value of [null, { ...active, id: "b" }, { ...active, lockerId: "other" }])
    await assert.rejects(resolve(archive, async () => value));
  await assert.rejects(findShortcutReservation({ ...draft }, archive,
    async d => d === draft ? active : { ...active, id: "b" }, current));
  let valid = true;
  assert.equal(await findShortcutReservation(draft, empty,
    async () => { valid = false; return active; }, () => valid), undefined);
});

test("only explicit confirmation can send, and only once even after a lost response", async () => {
  const review = createReview(60000, () => 0);
  let posts = 0, pending;
  const send = valid => {
    pending = requestOnce(null, null, async () => "saved", valid, async key => {
      posts++;
      assert.equal(key, "saved");
      throw Error("response lost");
    });
  };
  assert.equal(posts, 0);
  review.confirm(send);
  review.confirm(send);
  await assert.rejects(pending, /response lost/);
  review.confirm(send);
  assert.equal(posts, 1);
});

test("cancellation, expiry or a stale READY while saving the key prevent dispatch", async () => {
  const expiresAt = "2032-01-01T12:00:05Z";
  const ready = { available: true, code: "READY", paymentState: "SUCCEEDED", unlockMode: "PHYSICAL",
    serverNow: startTime, commands: [], authorizationValidUntil: expiresAt,
    door: { state: "CLOSED", observedAt: startTime, expiresAt, fresh: true },
    output: { state: "INACTIVE", expiresAt } };
  for (const event of ["cancel", "expire", "stale"]) {
    let now = 0, pending;
    const review = createReview(event === "expire" ? 100 : 60000, () => now);
    review.confirm(valid => {
      pending = requestOnce(null, null, async () => {
        if (event === "cancel") review.cancel();
        else now = event === "expire" ? 100 : 5000;
        return "saved";
      }, () => valid() && canUnlock(mobileBase, { value: active }, ready, 0, now), assert.fail);
    });
    assert.equal(await pending, null);
    assert.equal(review.claimed(), true);
  }
  const cancelled = createReview(5000, () => 0);
  cancelled.cancel();
  cancelled.confirm(assert.fail);
  createReview(0, () => 0).confirm(assert.fail);
});
