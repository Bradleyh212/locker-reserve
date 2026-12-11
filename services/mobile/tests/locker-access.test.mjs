import { test } from "node:test";
import assert from "node:assert/strict";
import { reservationStatus, hour } from "../src/model.ts";

test("locker access is limited to the exact reservation window", () => {
  const slot = { start: 100000, hours: 2 };
  const end = slot.start + slot.hours * hour;

  assert.equal(reservationStatus(slot, slot.start - 1), "upcoming");
  assert.equal(reservationStatus(slot, slot.start), "active");
  assert.equal(reservationStatus(slot, end - 1), "active");
  assert.equal(reservationStatus(slot, end), "expired");
  assert.equal(reservationStatus(slot, end + 1), "expired");
});
