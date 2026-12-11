import { holdRemaining } from "./live-checkout-state.ts";
import { OwnedRequestError, physicalId, stagingCheckout, type Snapshot } from "./live-hold-contract.ts";

export type Locker = { id: string; code: string; location: string; displayName?: string | null; available?: boolean };
export type Slot = {
  start: number;
  hours: number;
  immediate?: boolean;
};
export type Booking = Slot & { id: string; locker: Locker };
export type Mode = "demo" | "live";

export const testLockerId =
  process.env.EXPO_PUBLIC_TEST_LOCKER_ID ?? "";

export const testLockerLocation =
  "Physical ESP32 bench test";

function legacyCustomerDiscoverable(locker: Locker) {
  return locker.id !== physicalId &&
    !/^(?:TEST|VERIFY|VERIFICATION|STAGING|SIM|PAYMENT[- _]VERIFICATION)(?:[- _]|$)/i.test(locker.code.trim());
}

export function lockerDisplayCode(locker: Pick<Locker, "code" | "displayName">) {
  return locker.displayName ?? locker.code;
}
export function ownedPendingHold(receipt: Snapshot, slot: Slot, observedAt: number, now: number) {
  return receipt.status === "HOLD" && holdRemaining(receipt, observedAt, now) > 0 &&
    Date.parse(receipt.startTime) < slot.start + slot.hours * hour &&
    Date.parse(receipt.endTime) > slot.start;
}
export function availabilityState(id: string, rows: Locker[], known: boolean, owned?: Snapshot) {
  if (!known) return "unknown";
  if (owned?.lockerId === id) return "owned";
  const flag = rows.find((locker) => locker.id === id)?.available;
  return flag === true ? "available" : flag === false ? "unavailable" : "unknown";
}
export const availabilityColor = {
  available: "#16865D", unavailable: "#8F001A", owned: "#946000", unknown: "#6B7280",
};
export const availabilityLabel = {
  available: "Available", unavailable: "Unavailable", owned: "Your pending hold", unknown: "Availability unknown",
};
export const hour = 3_600_000;
export const demoRate = 2;
export const catalog: Locker[] = [
  { id: "uc-104", code: "L-104", location: "University Centre" },
  { id: "uc-108", code: "L-108", location: "University Centre" },
  { id: "mo-203", code: "M-203", location: "Morisset Library" },
  { id: "st-102", code: "S-102", location: "STEM Complex" },
];
export function firstStart(now = Date.now()) {
  const interval = hour / 4;
  return (Math.floor(now / interval) + 1) * interval;
}
export function resolveSlot(slot: Slot, now = Date.now()): Slot {
  return {
    start: slot.immediate ? now : slot.start,
    hours: slot.hours,
  };
}

export function overlaps(a: Slot, b: Slot) {
  return (
    a.start < b.start + b.hours * hour && b.start < a.start + a.hours * hour
  );
}
export function available(
  slot: Slot,
  bookings: Booking[],
  now = Date.now(),
) {
  const requested = resolveSlot(slot, now);
  return catalog.filter(
    (l) => !bookings.some((b) => b.locker.id === l.id && overlaps(requested, b)),
  );
}
export function validSlot(slot: Slot, now = Date.now()) {
  return (
    Number.isFinite(slot.start) &&
    (slot.immediate === true || slot.start > now) &&
    [1, 2, 4].includes(slot.hours)
  );
}
export function isLocker(value: unknown): value is Locker {
  if (!value || typeof value !== "object") return false;
  return ["id", "code", "location"].every(
    (k) =>
      typeof Reflect.get(value, k) === "string" &&
      Reflect.get(value, k).trim().length > 0,
  );
}
export function restoreBookings(text: string | null): Booking[] {
  const values: unknown = JSON.parse(text ?? "[]");
  if (
    !Array.isArray(values) ||
    !values.every(
      (v) =>
        v &&
        typeof v.id === "string" &&
        isLocker(v.locker) &&
        catalog.some((l) => l.id === v.locker.id) &&
        Number.isSafeInteger(v.start) &&
        [1, 2, 4].includes(v.hours),
    )
  )
    throw Error("Saved previews could not be read.");
  return values;
}
export function availabilityUrl(base: string, slot: Slot) {
  if (slot.immediate) {
    throw Error("Immediate reservations are demo-only.");
  }
  let url: URL;
  try {
    url = new URL(base);
  } catch {
    throw Error(
      "Configure EXPO_PUBLIC_API_BASE_URL to browse connected lockers.",
    );
  }
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (
    !(url.protocol === "https:" || (local && url.protocol === "http:")) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  )
    throw Error(
      "Use an HTTPS API address without credentials, query parameters or a fragment.",
    );
  url.pathname =
    url.pathname.replace(/\/$/, "") + "/public/lockers/availability";
  url.searchParams.set("startTime", new Date(slot.start).toISOString());
  url.searchParams.set(
    "endTime",
    new Date(slot.start + slot.hours * hour).toISOString(),
  );
  return url.toString();
}
export async function readAvailability(
  base: string,
  slot: Slot,
  signal: AbortSignal,
  request = fetch,
  prototypeInvite?: string,
  ownerToken?: string,
): Promise<{ rows: Locker[]; complete: boolean; prototypeVisibilityMs?: number }> {
  const url = new URL(availabilityUrl(base, slot));

  const trusted = stagingCheckout(base, "native");
  const scoped = trusted && (prototypeInvite || ownerToken);
  const response = await request(url.toString(), {
    method: "GET",
    credentials: "omit",
    headers: {
      Accept: "application/vnd.lockerreserve.availability.v2+json",
      ...(trusted && ownerToken ? { Authorization: `LockerOwner ${ownerToken}` } :
        trusted && prototypeInvite ? { Authorization: `LockerPrototype ${prototypeInvite}` } : {}),
    },
    redirect: "error",
    signal,
  });
  if (response.status === 401 && trusted && ownerToken) throw new OwnedRequestError(401);
  if (!response.ok)
    throw Error(
      response.status === 403
        ? "This network is outside the staging allowlist."
        : "Availability is temporarily unavailable.",
    );
  const data = await response.json();
  const legacy = Array.isArray(data);
  const rows: unknown = legacy ? data : data?.version === 2 ? data.lockers : undefined;
  if (!Array.isArray(rows) || !rows.every(isLocker) || rows.some((row) =>
    (legacy ? row.available !== undefined : typeof row.available !== "boolean") ||
    (row.displayName != null && typeof row.displayName !== "string")))
    throw Error("The availability response was unexpected.");
  const prototypeVisibilityMs = data?.prototypeVisibilityMs;
  return {
    complete: !legacy,
    ...(scoped && !legacy && Number.isSafeInteger(prototypeVisibilityMs) && prototypeVisibilityMs > 0
      ? { prototypeVisibilityMs } : {}),
    rows: (legacy ? rows.filter(legacyCustomerDiscoverable) : rows).map(({ id, code, location, displayName, available }) => ({
      id, code, location, ...(displayName != null ? { displayName } : {}),
      available: legacy || available,
    })),
  };
}
export const dateLabel = (ms: number) =>
  new Date(ms).toLocaleDateString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
  });
export const timeLabel = (ms: number) =>
  new Date(ms).toLocaleTimeString(undefined, {
    hour: "numeric",
    minute: "2-digit",
  });

export function reservationStatus(slot: Slot, now = Date.now()) {
  if (now < slot.start) return "upcoming";
  if (now >= slot.start + slot.hours * hour) return "expired";
  return "active";
}
