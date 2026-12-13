import assert from "node:assert/strict";
import test from "node:test";
import { mobileBase, physicalId, stagingBase } from "../src/live-hold-contract.ts";
import { availabilityColor, availabilityState, readAvailability } from "../src/model.ts";
import { discoverPrivatePoint, privateMapPoint } from "../src/private-map.ts";

const point = { latitude: 1, longitude: -2 };
const local = { latitude: 3, longitude: 4 };
const locker = { id: physicalId, code: "L-001", location: "Fixture" };
const signal = new AbortController().signal;
const release = (visible, id, remote) => privateMapPoint(visible, id, remote, false, local);

test("Release joins owner discovery to v2 availability even when L-001 is unavailable", async () => {
  for (const available of [true, false]) {
    const request = async (url, init) => {
      assert.equal(init.headers.Authorization, "LockerOwner owner-fixture");
      assert.equal(init.credentials, "omit");
      assert.equal(init.redirect, "error");
      assert.equal(init.signal, signal);
      if (url.startsWith(mobileBase + "/public/lockers/availability?"))
        return Response.json({ version: 2, prototypeVisibilityMs: 5000,
          lockers: [{ ...locker, available }] });
      assert.equal(url, mobileBase + "/public/lockers/discovery");
      return Response.json([{ id: "other", ...local }, { ...locker, ...point }]);
    };
    const sample = await readAvailability(mobileBase, { start: 10000, hours: 1 },
      signal, request, "invite-fixture", "owner-fixture");
    const remote = await discoverPrivatePoint(mobileBase, signal, request, "invite-fixture", "owner-fixture");
    assert.deepEqual(release(sample.prototypeVisibilityMs > 0, sample.rows[0].id, remote), point);
    const state = availabilityState(physicalId, sample.rows, true);
    assert.equal(availabilityColor[state], available ? "#16865D" : "#8F001A");
    assert.equal(availabilityState(physicalId, sample.rows, true, { lockerId: physicalId }), "owned");
  }
});

test("Release drops stale pins on expiry, logout, or missing inventory despite a recovered hold", () => {
  assert.equal(release(false, physicalId, point), null);
  assert.equal(release(true, undefined, point), null);
  assert.equal(release(true, "other", point), null);
  assert.equal(release(true, physicalId, null), null);
  assert.equal(privateMapPoint(false, "local-fixture", null, true, local), local);
});

test("Discovery fails closed on revocation, malformed coordinates and ambiguous IDs", async () => {
  for (const response of [
    new Response(null, { status: 401 }), new Response(null, { status: 403 }),
    Response.json([]), Response.json([{ ...locker, latitude: null, longitude: 1 }]),
    Response.json([{ ...locker, latitude: 91, longitude: 0 }]),
    Response.json([{ ...locker, latitude: 0, longitude: -181 }]),
    Response.json([{ ...locker, ...point }, { ...locker, ...local }]),
  ]) {
    const remote = await discoverPrivatePoint(mobileBase, signal, async () => response, "", "owner-fixture");
    assert.equal(release(true, physicalId, remote), null);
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
    return Response.json([{ ...locker, ...point }]);
  };
  assert.equal(await discoverPrivatePoint(stagingBase, controller.signal, request, "invite-fixture"), null);
});
