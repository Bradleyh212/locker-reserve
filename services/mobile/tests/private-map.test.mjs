import assert from "node:assert/strict";
import test from "node:test";
import { mobileBase, physicalId, stagingBase } from "../src/live-hold-contract.ts";
import { availabilityColor, availabilityState, readAvailability } from "../src/model.ts";
import { discoverPrivatePoint, watchPrivatePoint } from "../src/private-map.ts";

const point = { latitude: 1, longitude: -2 };
const local = { latitude: 3, longitude: 4 };
const locker = { id: physicalId, code: "L-001", location: "Fixture" };
const signal = new AbortController().signal;
const responseFor = (lockers, prototypeVisibilityMs = 5000) =>
  Response.json({ version: 2, prototypeVisibilityMs, lockers });
const flush = () => new Promise(resolve => setImmediate(resolve));

test("cold discovery precedes time selection and remains independent of availability", async () => {
  const calls = [];
  let visible;
  const request = async (url, init) => {
    calls.push(url);
    assert.equal(init.headers.Authorization, "LockerOwner owner-fixture");
    assert.equal(init.credentials, "omit");
    assert.equal(init.redirect, "error");
    assert.equal(init.headers.Accept, "application/vnd.lockerreserve.discovery.v2+json");
    return responseFor([{ id: "other", ...local }, { ...locker, ...point }]);
  };
  const stop = watchPrivatePoint(
    abort => discoverPrivatePoint(mobileBase, abort, request, "invite-fixture", "owner-fixture"),
    grant => { visible = grant?.point; });
  try {
    await flush();
    assert.deepEqual(visible, point);
    assert.equal(availabilityState(physicalId, [], false), "unknown");
    for (const [hours, available] of [[1, true], [2, false]]) {
      const sample = await readAvailability(mobileBase, { start: 10000, hours }, signal,
        async () => responseFor([{ ...locker, available }]), "", "owner-fixture");
      const state = availabilityState(physicalId, sample.rows, true);
      assert.equal(availabilityColor[state], available ? "#16865D" : "#8F001A");
      assert.equal(availabilityState(physicalId, sample.rows, true, { lockerId: physicalId }), "owned");
      assert.deepEqual(visible, point);
    }
    await assert.rejects(readAvailability(mobileBase, { start: 10000, hours: 4 }, signal,
      async () => { throw Error("offline"); }));
    assert.deepEqual(visible, point);
    assert.deepEqual(calls, [mobileBase + "/public/lockers/discovery"]);
  } finally { stop(); }
  assert.equal(visible, undefined);
});

test("a missed refresh retains only the unexpired grant and cannot extend owner access", async t => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  t.mock.method(performance, "now", () => 0);
  let reads = 0;
  const pins = [];
  const stop = watchPrivatePoint(async () => {
    if (++reads > 1) throw Error("offline");
    return { point, expiresAt: 12000 };
  }, grant => pins.push(grant?.point), 10000);
  await flush();
  t.mock.timers.tick(9999);
  await flush();
  assert.equal(reads, 2);
  assert.deepEqual(pins, [point]);
  t.mock.timers.tick(1);
  assert.deepEqual(pins, [point, undefined]);
  stop();
});

test("foreground resume reads immediately, ignores a late background response and drops revoked pins", async t => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  const pending = Promise.withResolvers();
  let visible;
  const publish = grant => { visible = grant?.point; };
  const stop = watchPrivatePoint(() => pending.promise, publish);
  stop();
  let reads = 0;
  const resumed = watchPrivatePoint(async () => ++reads === 1
    ? { point, expiresAt: performance.now() + 15000 } : null, publish);
  await flush();
  assert.deepEqual(visible, point);
  pending.resolve({ point: local, expiresAt: performance.now() + 15000 });
  await flush();
  assert.deepEqual(visible, point);
  t.mock.timers.tick(8000);
  await flush();
  assert.equal(visible, undefined);
  resumed();
});

test("discovery charges network time against the invite deadline", async t => {
  let clock = 100;
  t.mock.method(performance, "now", () => clock);
  const request = async () => {
    clock += 5000;
    return responseFor([{ ...locker, ...point }]);
  };
  assert.equal(await discoverPrivatePoint(stagingBase, signal, request, "invite"), null);
});

test("Discovery fails closed on revocation, malformed coordinates and ambiguous IDs", async () => {
  for (const response of [
    new Response(null, { status: 401 }), new Response(null, { status: 403 }),
    Response.json([{ ...locker, ...point }]), responseFor([{ ...locker, ...point }], 0),
    responseFor([{ ...locker, ...point }], "invalid"), responseFor([]),
    responseFor([{ ...locker, latitude: null, longitude: 1 }]),
    responseFor([{ ...locker, latitude: 91, longitude: 0 }]),
    responseFor([{ ...locker, latitude: 0, longitude: -181 }]),
    responseFor([{ ...locker, ...point }, { ...locker, ...local }]),
  ]) {
    const remote = await discoverPrivatePoint(mobileBase, signal, async () => response, "", "owner-fixture");
    assert.equal(remote, null);
  }
});

test("Discovery never sends credentials to untrusted origins or reuses a cancelled result", async () => {
  const unexpected = () => assert.fail("unexpected network request");
  assert.equal(await discoverPrivatePoint(mobileBase + ".invalid", signal, unexpected, "", "owner-fixture"), null);
  assert.equal(await discoverPrivatePoint(mobileBase, signal, unexpected), null);
  const controller = new AbortController();
  const request = async (url, init) => {
    assert.equal(url, stagingBase + "/public/lockers/discovery");
    assert.equal(init.headers.Authorization, "LockerPrototype invite-fixture");
    controller.abort();
    return responseFor([{ ...locker, ...point }]);
  };
  assert.equal(await discoverPrivatePoint(stagingBase, controller.signal, request, "invite-fixture"), null);
});
