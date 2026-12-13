import assert from "node:assert/strict";
import test from "node:test";
import { stripeReturnURL, isStripeReturn } from "../src/stripe-return.ts";
import { localBase, physicalId, stagingBase } from "../src/live-hold-contract.ts";
import { liveReservationStatus } from "../src/live-checkout-state.ts";
import { payable, runPayment } from "../src/live-payment.ts";
import { canUnlock, currentCommand, freshDoor, mayReplaceKey, readUnlockChecks, requestOnce } from "../src/live-access-contract.ts";

const value = {
  lockerId: physicalId, id: "0a85e983-39df-4d7b-aa88-bcd609bc43e2", amount: 1200, currency: "cad",
  status: "HOLD", paymentState: "UNPAID", hasPayment: true, canPay: true,
  reconciliationRequired: false, serverNow: "2026-12-10T12:00:00Z",
  expiresAt: "2026-12-10T12:10:00Z", startTime: "2026-12-10T12:15:00Z", endTime: "2026-12-10T13:15:00Z",
};
const sample = { value, observedAt: 0 };

test("a bound unpaid intent can resume but the original hold deadline closes payment", () => {
  assert.equal(payable(sample, 599999), true);
  assert.equal(payable(sample, 600000), false);
  assert.equal(payable({ ...sample, value: { ...value, canPay: undefined } }, 0), false);
});

test("sheet return never confirms payment and triggers authenticated reconciliation", async () => {
  let reads = 0;
  const processing = { ...sample, value: { ...value, paymentState: "PROCESSING", canPay: false } };
  const result = await runPayment(value, async () => ++reads === 3 ? processing : sample,
    async () => ({ sample, secret: "fixture" }), async () => true, async () => "returned", () => 0);
  assert.deepEqual(result, { final: processing, outcome: "returned" });
});

test("expiry during sheet initialization prevents presentation", async () => {
  let now = 0;
  const result = await runPayment(value, async () => sample,
    async () => ({ sample, secret: "fixture" }), async () => { now = 600000; return true; },
    async () => assert.fail("expired sheet presented"), () => now);
  assert.equal(result.outcome, "unavailable");
});

test("live reservations use server time and require verified payment", () => {
  const start = Date.parse(value.startTime);
  const end = Date.parse(value.endTime);
  assert.equal(liveReservationStatus(value, Date.parse(value.serverNow)), "pending");
  assert.equal(liveReservationStatus(value, start), "unverified");
  const paid = { ...value, status: "CONFIRMED", paymentState: "SUCCEEDED" };
  assert.equal(liveReservationStatus(paid, start - 1), "upcoming");
  assert.equal(liveReservationStatus(paid, start), "active");
  assert.equal(liveReservationStatus(paid, end), "expired");
  assert.equal(liveReservationStatus({ ...paid, status: "CANCELLED" }, start), "cancelled");
  assert.equal(liveReservationStatus({ ...paid, reconciliationRequired: true }, start), "unverified");
});

test("local and explicitly enabled physical access require paid, fresh closed-door readiness", () => {
  const paid = { ...sample, value: { ...value, status: "CONFIRMED", paymentState: "SUCCEEDED" } };
  const readiness = { available: true, code: "READY", paymentState: "SUCCEEDED", commands: [],
    output: { state: "INACTIVE", expiresAt: "2026-12-10T12:15:01Z" },
    serverNow: value.startTime, authorizationValidUntil: "2026-12-10T12:15:00.600Z",
    door: { state: "CLOSED", observedAt: "2026-12-10T12:14:46Z", expiresAt: "2026-12-10T12:15:01Z", fresh: true } };
  assert.equal(canUnlock(stagingBase, paid, readiness, 0, 0), false);
  const physical = { ...readiness, unlockMode: "PHYSICAL" };
  assert.equal(canUnlock(stagingBase, paid, physical, 0, 0), true);
  assert.equal(canUnlock(stagingBase, sample, physical, 0, 0), false);
  assert.equal(canUnlock(stagingBase, paid, { ...physical, available: false }, 0, 0), false);
  assert.equal(canUnlock("https://example.invalid", paid, physical, 0, 0), false);
  assert.equal(canUnlock(localBase, sample, readiness, 0, 0), false);
  assert.equal(canUnlock(localBase, paid, readiness, 0, 0), true);
  assert.equal(canUnlock(localBase, paid, readiness, 0, 599), true);
  assert.equal(canUnlock(localBase, paid, readiness, 0, 600), false);
  assert.equal(freshDoor(readiness, 999), "CLOSED");
  assert.equal(freshDoor(readiness, 1000), "UNKNOWN");
  assert.equal(freshDoor({ ...readiness, door: { ...readiness.door, expiresAt: undefined } }, 0), "UNKNOWN");
  assert.equal(freshDoor({ ...readiness, door: { ...readiness.door, fresh: false } }, 0), "UNKNOWN");
});

test("a deliberate retry reuses the pre-POST key until its command is recovered", async () => {
  const events = [];
  const post = async (key) => { events.push(key); throw Error("lost response"); };
  await assert.rejects(requestOnce(null, null, async () => { events.push("persist"); return "first"; }, () => true, post));
  assert.deepEqual(events, ["persist", "first"]);
  await assert.rejects(requestOnce("first", null, async () => assert.fail("existing key replaced"), () => true, post));
  assert.deepEqual(events, ["persist", "first", "first"]);
  assert.equal(await requestOnce("first", { status: "OUTCOME_UNKNOWN" }, async () => assert.fail(), () => true, post), null);
});


test("only the dedicated native payment callback can be forwarded to Stripe", () => {
  assert.equal(isStripeReturn(stripeReturnURL), true);
  assert.equal(isStripeReturn(stripeReturnURL + "?result=fixture"), true);
  assert.equal(isStripeReturn(stripeReturnURL + "-other"), false);
  assert.equal(isStripeReturn("https://example.invalid/stripe-redirect"), false);
  assert.equal(isStripeReturn("lockerreserve://live-reservation"), false);
});

test("a server revocation during preparation prevents opening PaymentSheet", async () => {
  const revoked = { ...sample, value: { ...value, canPay: false, reconciliationRequired: true } };
  let reads = 0;
  const result = await runPayment(value, async () => ++reads === 1 ? sample : revoked,
    async () => ({ sample, secret: "fixture" }), async () => true,
    async () => assert.fail("revoked sheet presented"), () => 0);
  assert.equal(result.final, revoked);
});

test("owned presentation appears while key checks are pending and cannot authorize a different ID", async () => {
  const { readKeyParts, rememberPresentation, presentationFor } = await import("../src/key-presentation.ts");
  let finish;
  const pending = new Promise(resolve => { finish = resolve; });
  let completed = false;
  const result = readKeyParts(async () => sample, () => pending, rememberPresentation)
    .then(value => { completed = true; return value; });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(presentationFor(value.id), sample);
  assert.equal(presentationFor("other"), undefined);
  assert.equal(completed, false);
  finish(null);
  assert.equal((await result).access, null);
});


test("current receipt recovery never opens history when the requested receipt verifies", async () => {
  const { readCurrentThenArchived } = await import("../src/key-presentation.ts");
  const current = { key: "current" };
  assert.equal(await readCurrentThenArchived(async () => current,
    async () => assert.fail("history opened"), async draft => {
      assert.equal(draft, current);
      return sample;
    }), sample);
  for (const loadCurrent of [async () => current, async () => { throw Error("corrupt draft"); }]) {
    const archive = { key: "archive" };
    assert.equal(await readCurrentThenArchived(loadCurrent, async () => archive,
      async draft => draft === archive ? sample : null), sample);
  }
  const missing = await readCurrentThenArchived(async () => current, async () => null, async () => null);
  assert.equal(missing, null);
});

const paid = { ...sample, value: { ...value, status: "CONFIRMED", paymentState: "SUCCEEDED" } };
const expiresAt = "2026-12-10T12:15:05Z";
const ready = {
  available: true, code: "READY", paymentState: "SUCCEEDED", unlockMode: "PHYSICAL",
  commands: [], serverNow: value.startTime, authorizationValidUntil: expiresAt,
  door: { state: "CLOSED", observedAt: value.startTime, expiresAt, fresh: true },
  output: { state: "INACTIVE", expiresAt },
};
const unknown = { commandId: value.id, status: "OUTCOME_UNKNOWN", acknowledged: false };
const reviewed = { ...unknown, acknowledged: true };
const completed = { ...unknown, status: "OUTPUT_PULSE_COMPLETED" };

test("acknowledgement permits key rotation only with fresh READY and safe observations", async () => {
  assert.equal(mayReplaceKey(reviewed), true);
  for (const command of [unknown, { ...unknown, acknowledged: "true" },
    { ...reviewed, status: "DELIVERY_ATTEMPTED" }, { ...reviewed, status: "PENDING" }]) {
    assert.equal(mayReplaceKey(command), false);
    assert.equal(canUnlock(stagingBase, paid, ready, 0, 1, command), false);
    assert.equal(canUnlock(stagingBase, paid, { ...ready, commands: [command] }, 0, 1, completed), false);
  }
  const access = { ...ready, commands: [reviewed] };
  for (const change of [
    { available: false }, { code: "COOLDOWN", retryAt: expiresAt }, { code: "LOCKER_UNAVAILABLE" },
    { door: { ...ready.door, fresh: false } }, { door: { ...ready.door, state: "OPEN" } },
    { output: null }, { output: { ...ready.output, state: "ACTIVE" } },
    { output: { ...ready.output, expiresAt: value.startTime } },
  ]) assert.equal(canUnlock(stagingBase, paid, { ...access, ...change }, 0, 1, reviewed), false);
  assert.equal(canUnlock(stagingBase, paid, access, 0, 5000, reviewed), false);
  assert.equal(canUnlock(stagingBase, paid, access, 0, 4999, reviewed), true);
  assert.equal(currentCommand({ key: "one", command: reviewed, access }).status, "OUTCOME_UNKNOWN");
});

test("lost POST, offline lookup and cooldown recover by reads only before consecutive gestures", async () => {
  const posts = [];
  let key = null;
  const persist = async () => (key = "key-" + (posts.length + 1));
  const post = async saved => {
    assert.equal(saved, key);
    posts.push(saved);
    if (posts.length === 1) throw Error("lost response");
    return { ...completed, commandId: saved };
  };
  await assert.rejects(requestOnce(null, null, persist, () => true, post));
  const read = (access, lookup) => readUnlockChecks(async () => access, async () => key, lookup);
  await assert.rejects(read(ready, async () => { throw Error("offline"); }));
  const missing = await read({ ...ready, commands: [completed] }, async () => null);
  assert.equal(currentCommand(missing), null);
  const eligible = state => canUnlock(stagingBase, paid, state.access, 0, 10, state.command);
  const gesture = state => requestOnce(state.key, state.command, persist, () => eligible(state), post);
  const pending = await read(ready, async () => unknown);
  assert.equal(await gesture(pending), null);
  const cooling = await read({ ...ready, code: "COOLDOWN", retryAt: expiresAt }, async () => reviewed);
  assert.equal(await gesture(cooling), null);
  const recovered = await read({ ...ready, commands: [reviewed] }, async saved => {
    assert.equal(saved, "key-1");
    return reviewed;
  });
  assert.equal(eligible(recovered), true);
  assert.deepEqual(posts, ["key-1"]);
  const second = await gesture(recovered);
  await gesture(await read({ ...ready, commands: [second, reviewed] }, async () => second));
  assert.deepEqual(posts, ["key-1", "key-2", "key-3"]);
});

test("backgrounding during key persistence cancels the gesture without a deferred POST", async () => {
  let active = true;
  let posts = 0;
  const result = await requestOnce("old", reviewed, async () => {
    active = false;
    return "saved";
  }, () => active, async () => { posts++; });
  assert.equal(result, null);
  active = true;
  const resumed = await readUnlockChecks(async () => ready, async () => "saved", async () => null);
  assert.equal(canUnlock(stagingBase, paid, resumed.access, 0, 1, resumed.command), true);
  assert.equal(posts, 0);
});
