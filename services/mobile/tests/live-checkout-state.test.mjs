import test from "node:test";
import assert from "node:assert/strict";
import { clearableReceipt, holdClock, holdRemaining, reservationLabel, reservationWindowLabel, reservationListPresentation, reservationGroups, reservationGroup } from "../src/live-checkout-state.ts";
const snapshot = { status: "HOLD", paymentState: "UNPAID", hasPayment: false, reconciliationRequired: false, expiresAt: "2030-01-01T12:10:00Z", serverNow: "2030-01-01T12:00:00Z" };
test("hold clock uses server deadline and elapsed monotonic time", () => {
  assert.equal(holdRemaining(snapshot, 100, 100), 600000);
  assert.equal(holdClock(holdRemaining(snapshot, 100, 18100)), "9:42");
  assert.equal(holdRemaining(snapshot, 100, 700000), 0);
  assert.equal(holdRemaining(snapshot, 100, 0), 600000);
});
test("only server terminal unpaid unbound receipts can be discarded", () => {
  assert.equal(clearableReceipt(snapshot), false);
  assert.equal(clearableReceipt({ ...snapshot, status: "CANCELLED" }), true);
  assert.equal(clearableReceipt({ ...snapshot, status: "EXPIRED", hasPayment: true }), false);
  assert.equal(clearableReceipt({ ...snapshot, status: "EXPIRED", reconciliationRequired: true }), false);
  assert.equal(clearableReceipt({ ...snapshot, status: "EXPIRED", paymentState: "SUCCEEDED" }), false);
});

test("customer labels preserve payment uncertainty and terminal states", () => {
  assert.equal(reservationLabel(snapshot, 60000), "Awaiting payment");
  assert.equal(reservationLabel(snapshot, 0), "Hold deadline reached — refresh status");
  assert.equal(reservationLabel({ ...snapshot, hasPayment: true }, 60000), "Checking payment status");
  assert.equal(reservationLabel({ ...snapshot, reconciliationRequired: true }, 60000), "Checking payment status");
  assert.equal(reservationLabel({ ...snapshot, status: "CANCELLED" }, 0), "Cancelled");
  assert.equal(reservationLabel({ ...snapshot, status: "EXPIRED" }, 0), "Expired unpaid hold");
  assert.notEqual(reservationLabel({ ...snapshot, status: "CONFIRMED" }, 0), "Confirmed");
  assert.equal(reservationLabel({ ...snapshot, status: "CONFIRMED", hasPayment: true, paymentState: "SUCCEEDED" }, 0), "Confirmed");
});

test("reservation windows omit duplicated dates and seconds but preserve overnight dates", () => {
  const iso = (y, m, d, h, min) => new Date(y, m - 1, d, h, min).toISOString();
  const now = new Date(2026, 11, 10, 10).getTime();
  assert.equal(reservationWindowLabel(iso(2026,12,10,10,15), iso(2026,12,10,12,15), now), "Today · 10:15 AM – 12:15 PM");
  assert.equal(reservationWindowLabel(iso(2026,12,11,23,0), iso(2026,12,12,1,0), now), "Dec 11 · 11:00 PM – Dec 12 · 1:00 AM");
  assert.match(reservationWindowLabel(iso(2027,1,1,10,0), iso(2027,1,1,12,0), now), /Jan 1, 2027/);
});
test("only verified terminal unpaid receipts move to past; unresolved holds stay recoverable", () => {
  assert.equal(reservationListPresentation(snapshot, 60000).action, "Resume checkout");
  assert.equal(reservationListPresentation(snapshot, 0).action, "Check reservation status");
  for (const status of ["EXPIRED", "CANCELLED"]) {
    const terminal = { ...snapshot, status };
    assert.deepEqual(reservationListPresentation(terminal, 0), { heading: "Past reservations", action: "View details", past: true });
    assert.equal(reservationListPresentation({ ...terminal, reconciliationRequired: true }, 0).past, false);
    assert.equal(reservationListPresentation({ ...terminal, hasPayment: true }, 0).past, false);
  }
  assert.equal(reservationListPresentation(null, 0).action, "Check reservation status");
});

test("reservation sections show active, pending, upcoming and past in order", () => {
  const now = Date.parse(snapshot.serverNow);
  const paid = { ...snapshot, status: "CONFIRMED", hasPayment: true, paymentState: "SUCCEEDED" };
  const window = (start, end) => ({ startTime: new Date(now + start).toISOString(), endTime: new Date(now + end).toISOString() });
  const upcoming = { ...paid, ...window(1000, 60000) };
  const active = { ...paid, ...window(-1000, 60000) };
  const completed = { ...paid, ...window(-60000, -1000) };
  const expired = { ...snapshot, status: "EXPIRED" };
  const cancelled = { ...snapshot, status: "CANCELLED" };
  const displayed = reservationGroups.flatMap((group) =>
    [upcoming, completed, expired, active, cancelled, snapshot].filter((value) => reservationGroup(value, now) === group));
  assert.deepEqual(displayed, [active, snapshot, upcoming, completed, expired, cancelled]);
  assert.equal(reservationGroup({ ...expired, reconciliationRequired: true }, now), "pending");
});
