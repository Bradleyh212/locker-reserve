import test from "node:test";
import { Buffer } from "node:buffer";
import assert from "node:assert/strict";
import { tokenFromBytes, parseDraft, holdRequest, physicalId, stagingBase } from "../src/live-hold-contract.ts";
const bytes = Uint8Array.from({ length: 32 }, (_, i) => i);
const draft = { key: "12345678-1234-4234-8234-123456789abc", token: tokenFromBytes(bytes), terms: { lockerId: physicalId, startTime: "2030-01-01T12:00:00.000Z", endTime: "2030-01-01T14:00:00.000Z" } };
const snapshot = { ...draft.terms, id: "12345678-1234-4234-8234-123456789abc", status: "HOLD", paymentState: "UNPAID", expiresAt: "2030-01-01T11:10:00.000Z", serverNow: "2030-01-01T11:00:00.000Z", amount: 1000, currency: "cad", hasPayment: false, reconciliationRequired: false };
test("32-byte token is canonical base64url; invalid drafts fail", () => {
  assert.equal(draft.token, Buffer.from(bytes).toString("base64url"));
  assert.deepEqual(parseDraft(JSON.stringify(draft)), draft);
  assert.throws(() => parseDraft(JSON.stringify({ ...draft, token: "bad" })));
});
test("hold sends exact terms, proof and stable key; recovery is GET only", async () => {
  const calls = [];
  const mock = async (url, init) => { calls.push([url, init]); return Response.json(snapshot); };
  await holdRequest(stagingBase, draft, "create", undefined, mock);
  await holdRequest(stagingBase, draft, "recover", undefined, mock);
  assert.equal(calls[0][1].method, "POST");
  assert.deepEqual(JSON.parse(calls[0][1].body), draft.terms);
  assert.equal(calls[1][1].method, "GET");
  assert.equal(calls[1][1].body, undefined);
  for (const [url, init] of calls) {
    assert.equal(init.headers.Authorization, `Bearer ${draft.token}`);
    assert.equal(init.headers["Idempotency-Key"], draft.key);
    assert.ok(!url.includes(draft.token));
  }
});
test("wrong origin, malformed response, mismatch and missing recovery", async () => {
  const never = async () => { throw Error("must not fetch"); };
  await assert.rejects(holdRequest("https://other.test", draft, "create", undefined, never), /configuration/);
  assert.equal(await holdRequest(stagingBase, draft, "recover", undefined, async () => new Response("", { status: 404 })), null);
  await assert.rejects(holdRequest(stagingBase, draft, "create", undefined, async () => Response.json({ ...snapshot, lockerId: "wrong" })));
});

test("only an authenticated, definitive first attempt rejection can clear a draft", async () => {
  const { submitHold, HoldRejected } = await import("../src/live-hold-contract.ts");
  let clears = 0;
  const clear = async () => { clears++; };
  const reject = async () => Response.json({
    statusCode: 400, message: "Locker is already reserved for that time range",
  }, { status: 400 });
  const create = () => holdRequest(stagingBase, draft, "create", undefined, reject);
  await assert.rejects(submitHold(true, create, clear), HoldRejected);
  assert.equal(clears, 1);
  await assert.rejects(submitHold(false, create, clear), HoldRejected);
  for (const status of [400, 403, 404, 409, 500, 503]) {
    await assert.rejects(submitHold(true, () => holdRequest(stagingBase, draft, "create", undefined,
      async () => new Response("", { status })), clear));
  }
  await assert.rejects(submitHold(true, async () => { throw Error("lost response"); }, clear));
  assert.equal(clears, 1);
});

test("owned transport rejects redirects before resending the bearer proof", async () => {
  await assert.rejects(holdRequest(stagingBase, draft, "recover", undefined, async (_url, init) => {
    assert.equal(init.redirect, "error");
    assert.equal(init.credentials, "omit");
    throw Error("redirect denied");
  }), /redirect denied/);
});


test("recovers valid archive entries on either side of a corrupt receipt", async () => {
  const { readReceiptArchive } = await import("../src/live-hold-contract.ts");
  const ids = [1, 2, 3].map(n => `11111111-1111-4111-8111-${String(n).padStart(12, "0")}`);
  const [first, bad, older] = ids;
  const terms = { lockerId: physicalId, startTime: "2030-01-01T10:00:00Z", endTime: "2030-01-01T11:00:00Z" };
  const token = "A".repeat(43);
  const rows = {
    [first]: { id: first, draft: { terms, token, key: first }, previous: bad },
    [bad]: { id: bad, draft: {}, previous: older },
    [older]: { id: older, draft: { terms, token, key: older }, previous: null },
  };
  const load = async key => JSON.stringify(rows[key]);
  const { entries, incomplete } = await readReceiptArchive(first, load);
  assert.equal(incomplete, true);
  assert.deepEqual(entries.map(entry => entry.id), [first, older]);
  const stopped = await readReceiptArchive(first, key => {
    assert.equal(key, first);
    return load(key);
  }, first);
  assert.equal(stopped.incomplete, false);
  assert.equal(stopped.entries.length, 1);
});

test("a staging invite rides in the redacted authorization header on creation only", async () => {
  const invite = "B".repeat(43);
  for (const operation of ["create", "recover"]) {
    await holdRequest(stagingBase, draft, operation, undefined, async (_url, init) => {
      assert.equal(init.headers.Authorization, operation === "create"
        ? `LockerPrototype ${draft.token}.${invite}` : `Bearer ${draft.token}`);
      return Response.json(snapshot);
    }, invite);
  }
});
