import { physicalId, trustedRemote } from "./live-hold-contract.ts";

type Point = { latitude: number; longitude: number };

export function validPoint(value: unknown): value is Point {
  if (!value || typeof value !== "object") return false;
  const p = value as Point;
  return Number.isFinite(p.latitude) && Math.abs(p.latitude) <= 90 &&
    Number.isFinite(p.longitude) && Math.abs(p.longitude) <= 180;
}

// A recovered hold can restore a List row, but cannot grant map access.
export function privateMapPoint(
  visible: boolean, lockerId: string | undefined, discovered: Point | null,
  debug: boolean, local: Point | null,
) {
  if (!lockerId) return null;
  if (visible && lockerId === physicalId && discovered) return discovered;
  return debug ? local : null;
}

export async function discoverPrivatePoint(
  base: string, signal: AbortSignal, request: typeof fetch,
  invite?: string, ownerToken?: string,
): Promise<Point | null> {
  if (!trustedRemote(base) || !(ownerToken || invite)) return null;
  const response = await request(base.replace(/\/$/, "") + "/public/lockers/discovery", {
    method: "GET", credentials: "omit", redirect: "error", signal,
    headers: { Authorization: ownerToken ? `LockerOwner ${ownerToken}` : `LockerPrototype ${invite}` },
  });
  if (!response.ok || signal.aborted) return null;
  const rows: unknown = await response.json();
  if (!Array.isArray(rows) || signal.aborted) return null;
  const matches = rows.filter(row => row?.id === physicalId);
  if (matches.length !== 1 || !validPoint(matches[0])) return null;
  const { latitude, longitude } = matches[0];
  return { latitude, longitude };
}
