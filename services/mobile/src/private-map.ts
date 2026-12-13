import { physicalId, trustedRemote } from "./live-hold-contract.ts";

type Point = { latitude: number; longitude: number };

export function validPoint(value: unknown): value is Point {
  if (!value || typeof value !== "object") return false;
  const p = value as Point;
  return Number.isFinite(p.latitude) && Math.abs(p.latitude) <= 90 &&
    Number.isFinite(p.longitude) && Math.abs(p.longitude) <= 180;
}

export type MapGrant = { point: Point; expiresAt: number };

// Coordinates never enter availability rows or persistent storage. Charge the
// full request time against the grant, and bound exposure if refreshes fail.
export async function discoverPrivatePoint(
  base: string, signal: AbortSignal, request: typeof fetch,
  invite?: string, ownerToken?: string, onUnauthorized?: () => void,
): Promise<MapGrant | null> {
  if (signal.aborted || !trustedRemote(base) || !(ownerToken || invite)) return null;
  const started = performance.now();
  const response = await request(base.replace(/\/$/, "") + "/public/lockers/discovery", {
    method: "GET", credentials: "omit", redirect: "error", signal,
    headers: {
      Accept: "application/vnd.lockerreserve.discovery.v2+json",
      Authorization: ownerToken ? `LockerOwner ${ownerToken}` : `LockerPrototype ${invite}`,
    },
  });
  if (signal.aborted) return null;
  if (response.status === 401 && ownerToken) onUnauthorized?.();
  if (response.status >= 500) throw Error("Discovery temporarily unavailable");
  if (!response.ok) return null;
  const data = await response.json().catch(() => null);
  const rows: unknown = data?.lockers;
  const lifetime = data?.prototypeVisibilityMs;
  if (signal.aborted || data?.version !== 2 || !Array.isArray(rows) ||
      !Number.isSafeInteger(lifetime) || lifetime <= 0) return null;
  const expiresAt = started + Math.min(20000, lifetime);
  const matches = rows.filter(row => row?.id === physicalId);
  if (expiresAt <= performance.now() || matches.length !== 1 || !validPoint(matches[0])) return null;
  const { latitude, longitude } = matches[0];
  return { point: { latitude, longitude }, expiresAt };
}

// One foreground subscription per credential, independent of slot and List
// renders. A transport error cannot renew a grant. A denial removes it now.
export function watchPrivatePoint(
  read: (signal: AbortSignal) => Promise<MapGrant | null>,
  publish: (grant: MapGrant | null) => void,
  sessionExpiry = Infinity,
) {
  let pending: AbortController | undefined;
  let expiry: ReturnType<typeof setTimeout> | undefined;
  async function refresh() {
    pending?.abort();
    const controller = new AbortController();
    pending = controller;
    const timeout = setTimeout(() => controller.abort(), 7500);
    try {
      const grant = await read(controller.signal);
      if (controller.signal.aborted) return;
      clearTimeout(expiry);
      const remaining = grant ? Math.min(grant.expiresAt, sessionExpiry) - performance.now() : 0;
      if (!grant || remaining <= 0) return publish(null);
      publish(grant);
      expiry = setTimeout(() => publish(null), Math.ceil(remaining));
    } catch {
      // Preserve only the unexpired grant while offline.
    } finally {
      clearTimeout(timeout);
    }
  }
  void refresh();
  const timer = setInterval(() => void refresh(), 8000);
  return () => {
    pending?.abort();
    clearInterval(timer);
    clearTimeout(expiry);
    publish(null);
  };
}
