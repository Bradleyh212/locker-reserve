import { test } from "node:test";
import assert from "node:assert/strict";
import {
  firstStart,
  resolveSlot,
  validSlot,
  available,
  catalog,
  availabilityUrl,
  hour,
} from "../src/model.ts";

test("scheduled starts use 15-minute intervals", () => {
  const now = new Date(2030, 0, 1, 14, 7).getTime();
  const expected = new Date(2030, 0, 1, 14, 15).getTime();

  assert.equal(firstStart(now), expected);
  assert.equal(firstStart(expected), expected + hour / 4);
});

test("immediate reservations resolve at confirmation", () => {
  const request = { start: 1000, hours: 2, immediate: true };
  const now = 5000;

  assert.equal(validSlot(request, now), true);
  assert.deepEqual(resolveSlot(request, now), {
    start: now,
    hours: 2,
  });
  assert.equal(validSlot({ start: 1000, hours: 2 }, now), false);
});

test("immediate availability respects overlapping bookings", () => {
  const now = 100000;
  const request = { start: 1000, hours: 2, immediate: true };

  const booking = {
    id: "preview-test",
    locker: catalog[0],
    start: now + hour,
    hours: 1,
  };

  assert.equal(
    available(request, [booking], now)
      .some((locker) => locker.id === booking.locker.id),
    false,
  );
});

test("connected API rejects immediate requests", () => {
  assert.throws(() => availabilityUrl(
    "https://example.test",
    { start: 1000, hours: 2, immediate: true },
  ));
});
