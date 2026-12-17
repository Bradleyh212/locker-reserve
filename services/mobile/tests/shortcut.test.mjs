import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import withLockerShortcuts from "../plugins/withLockerShortcuts.js";
import { createReview, findShortcutReservation } from "../src/shortcut-review.ts";
import { physicalId, mobileBase } from "../src/live-hold-contract.ts";
import { canUnlock, readUnlockChecks, requestOnce } from "../src/live-access-contract.ts";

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

test("rapid Cancel, Back and Done cannot dismiss during preparation or dispatch", async () => {
  const review = createReview(60000, () => 0);
  const cancel = review.phase();
  const saved = Promise.withResolvers();
  const posted = Promise.withResolvers();
  const response = Promise.withResolvers();
  const phases = [];
  let writes = 0;
  const posts = [];
  const confirm = () => review.confirm(async gate => {
    await requestOnce(null, null, () => {
      writes++;
      return saved.promise;
    }, gate.valid, key => {
      gate.markDispatched(key);
      posts.push(key);
      posted.resolve();
      return response.promise;
    });
  }, phase => phases.push(phase));

  const pending = confirm();
  const sending = review.phase();
  assert.equal(review.busy(), true);
  assert.equal(review.dismiss(cancel), false);
  assert.equal(review.dismiss(sending), false);
  await confirm();
  assert.equal(writes, 1);
  assert.deepEqual(posts, []);
  saved.resolve("saved");
  await posted.promise;
  assert.equal(review.dismiss(sending), false);
  assert.equal(review.dismiss(cancel), false);
  assert.equal(review.valid(), true);
  await confirm();
  assert.deepEqual(phases, ["sending"]);
  response.resolve({ status: "OUTPUT_PULSE_COMPLETED" });
  await pending;
  await confirm();
  assert.deepEqual(posts, ["saved"]);
  assert.deepEqual(phases, ["sending", { tracking: "saved" }]);
  assert.equal(review.busy(), false);
  assert.equal(review.dismiss(cancel), false);
  assert.equal(review.dismiss(sending), false);
  assert.equal(review.dismiss(review.phase()), true);
  assert.equal(review.dismiss(review.phase()), false);
});

test("lost response survives backgrounding and Done with read-only recovery and no duplicate confirmation", async () => {
  const review = createReview(60000, () => 0);
  let persisted;
  let posts = 0;
  const confirm = () => review.confirm(async gate => {
    await requestOnce(null, null, async () => (persisted = "saved"), gate.valid, async key => {
      gate.markDispatched(key);
      posts++;
      review.cancel();
      throw Error("response lost");
    });
  }, () => {});
  assert.equal(posts, 0);
  await confirm();
  assert.deepEqual(review.phase(), { tracking: persisted });
  assert.equal(review.dismiss(review.phase()), true);
  for (const command of [null, { status: "PENDING" }, { status: "OUTCOME_UNKNOWN" }]) {
    const checks = await readUnlockChecks(async () => null, async () => persisted, async key => {
      assert.equal(key, "saved");
      return command;
    });
    assert.deepEqual(checks.command, command);
    await confirm();
  }
  assert.equal(posts, 1);
});

test("failed preparation allows Done without repeating the write", async () => {
  const review = createReview(60000, () => 0);
  let attempts = 0;
  const confirm = () => review.confirm(async () => {
    attempts++;
    throw Error("key storage unavailable");
  }, () => {});
  await confirm();
  await confirm();
  assert.equal(attempts, 1);
  assert.equal(review.phase(), "not-sent");
  assert.equal(review.dismiss(review.phase()), true);
});

test("cancellation, expiry or a stale READY while saving the key prevent dispatch", async () => {
  const expiresAt = "2032-01-01T12:00:05Z";
  const ready = { available: true, code: "READY", paymentState: "SUCCEEDED", unlockMode: "PHYSICAL",
    serverNow: startTime, commands: [], authorizationValidUntil: expiresAt,
    door: { state: "CLOSED", observedAt: startTime, expiresAt, fresh: true },
    output: { state: "INACTIVE", expiresAt } };
  for (const event of ["cancel", "expire", "stale"]) {
    let now = 0, posts = 0;
    const review = createReview(event === "expire" ? 100 : 60000, () => now);
    await review.confirm(async gate => {
      await requestOnce(null, null, async () => {
        if (event === "cancel") review.cancel();
        else now = event === "expire" ? 100 : 5000;
        return "saved";
      }, () => gate.valid() && canUnlock(mobileBase, { value: active }, ready, 0, now), async () => { posts++; });
    }, () => {});
    assert.equal(posts, 0);
    assert.equal(review.phase(), "not-sent");
    assert.equal(review.claimed(), true);
  }
  const cancelled = createReview(5000, () => 0);
  assert.equal(cancelled.dismiss("ready"), true);
  await cancelled.confirm(assert.fail, assert.fail);
  await createReview(0, () => 0).confirm(assert.fail, assert.fail);
});
