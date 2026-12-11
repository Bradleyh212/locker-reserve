import assert from "node:assert/strict";
import test from "node:test";
import { createUnlockGesture } from "../src/unlock-gesture.ts";
import { nextAccessPoll, retryDelay } from "../src/live-access-contract.ts";
import { holdRequest, mobileBase, physicalId } from "../src/live-hold-contract.ts";

test("holds travel across ordinary renders, consumes a full slide once and rejects a partial", () => {
  const gesture = createUnlockGesture();
  gesture.start(200);
  assert.equal(gesture.progress(120), 0.6);
  assert.equal(gesture.progress(180), 0.9);
  assert.equal(gesture.release(189, true), false);
  gesture.start(200);
  assert.equal(gesture.release(190, true), true);
  assert.equal(gesture.release(200, true), false);
});

test("invalid authorization or a canceled gesture prevents a late release", () => {
  const gesture = createUnlockGesture();
  gesture.start(200);
  assert.equal(gesture.cancel(), true);
  assert.equal(gesture.release(200, true), false);
  gesture.start(200);
  assert.equal(gesture.release(200, false), false);
});

test("counts down from server bounds using receipt time and handles exact boundaries", () => {
  const readiness = {
    serverNow: "2032-01-01T00:00:00.000Z", retryAt: "2032-01-01T00:00:05.000Z",
  };
  assert.equal(retryDelay(readiness, 3000, 7999), 1);
  assert.equal(retryDelay(readiness, 3000, 8000), 0);
  assert.equal(retryDelay(readiness, 3000, 8100), 0);
});

test("a trusted mobile host keeps the owner session separate from booking proof and recovery", async () => {
  const draft = { token: "a".repeat(43), key: "63b82e6e-0f8c-48d7-8f12-27ae31c297d9",
    terms: { lockerId: physicalId, startTime: "2032-01-01T00:00:00Z", endTime: "2032-01-01T01:00:00Z" } };
  const login = "b".repeat(43);
  const seen = [];
  const request = async (url, init) => {
    seen.push({ url, method: init.method, headers: init.headers });
    return new Response(null, { status: 404 });
  };
  await assert.rejects(holdRequest(mobileBase, draft, "create", undefined, request, "expired-diagnostic-invite", login));
  await holdRequest(mobileBase, draft, "recover", undefined, request, "expired-diagnostic-invite", login);
  await assert.rejects(holdRequest("https://example.invalid", draft, "create", undefined, request, "expired-diagnostic-invite", login));
  assert.deepEqual(seen.map(x => x.method), ["POST", "GET"]);
  assert.equal(seen[0].headers.Authorization, `LockerOwner ${login}.${draft.token}`);
  assert.equal(seen[1].headers.Authorization, "Bearer " + draft.token);
  assert.ok(seen.every(x => !x.url.includes(login)));
});

test("refreshes at the server retry boundary and briefly after a result awaiting telemetry", () => {
  const completedAt = "2026-12-11T15:00:00.000Z";
  const command = { status: "OUTPUT_PULSE_COMPLETED", completedAt };
  const access = { code: "LOCKER_UNAVAILABLE", serverNow: "2026-12-11T15:00:04.000Z" };
  assert.equal(nextAccessPoll(access, command, 1000, 1000), 900);
  assert.equal(nextAccessPoll(access, command, 1000, 7000), undefined);
  assert.equal(nextAccessPoll({ ...access, code: "READY" }, command, 1000, 1000), undefined);
  assert.equal(nextAccessPoll({ ...access, code: "COOLDOWN", retryAt: "2026-12-11T15:00:05.000Z" },
    command, 1000, 1100), 900);
});
