// Keep ownership credentials out of URLs and logs.
export const stagingBase = "https://staging.lockerreserve.com/api";
export const mobileBase = "https://mobile.lockerreserve.com";
export function trustedRemote(base: string) {
  const origin = base.replace(/\/$/, "");
  return origin === stagingBase || origin === mobileBase;
}
export function stagingCheckout(base: string, platform: string) {
  return platform !== "web" && trustedRemote(base);
}
export const localBase = "https://localhost:3443";
export const physicalId = "518cf2f3-c0db-46b0-8138-f579f76aac3c";
export type Terms = { lockerId: string; startTime: string; endTime: string };
export type Draft = { terms: Terms; key: string; token: string };
export type Snapshot = {
  id: string; lockerId: string; startTime: string; endTime: string;
  status: string; paymentState: string; expiresAt: string; serverNow: string;
  amount: number; currency: string; hasPayment: boolean;
  reconciliationRequired: boolean;
  canPay?: boolean;
  locker?: { code: string; location: string; displayName?: string | null };
};
export const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
export function tokenFromBytes(bytes: Uint8Array) {
  if (bytes.length !== 32) throw Error("Invalid credential length");
  let result = "", bits = 0, buffer = 0;
  for (const byte of bytes) {
    buffer = (buffer << 8) | byte;
    bits += 8;
    while (bits >= 6) {
      bits -= 6;
      result += alphabet[(buffer >>> bits) & 63];
    }
  }
  if (bits) result += alphabet[(buffer << (6 - bits)) & 63];
  return result;
}
export function validTerms(t: Terms) {
  if (!t || !(t.lockerId === physicalId || uuid.test(t.lockerId)) || typeof t.startTime !== "string" || typeof t.endTime !== "string") return false;
  const start = Date.parse(t.startTime), end = Date.parse(t.endTime);
  return Number.isFinite(start) && Number.isFinite(end) && [1, 2, 4].includes((end - start) / 3600000);
}
export function parseDraft(raw: string): Draft {
  const d = JSON.parse(raw) as Draft;
  if (!d || !validTerms(d.terms) || typeof d.key !== "string" || !uuid.test(d.key) ||
      typeof d.token !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(d.token)) throw Error("Invalid saved receipt");
  return d;
}
export type ArchivedReceipt = { draft: Draft; id: string; previous: string | null };

export async function readReceiptArchive(
  head: string | null, readEntry: (key: string) => Promise<string | null>, stopAtId?: string,
) {
  const entries: ArchivedReceipt[] = [];
  const seen = new Set<string>();
  let pointer = head;
  let incomplete = false;
  while (pointer) {
    if (!uuid.test(pointer) || seen.has(pointer)) { incomplete = true; break; }
    seen.add(pointer);
    let entry: ArchivedReceipt | undefined;
    try {
      const raw = await readEntry(pointer);
      if (raw) entry = JSON.parse(raw);
    } catch { /* Retain receipts already loaded if an archive record cannot be decoded. */ }
    if (!entry) { incomplete = true; break; }
    try {
      const draft = parseDraft(JSON.stringify(entry.draft));
      if (draft.key !== pointer || !uuid.test(entry.id)) throw Error("Invalid reservation history");
      entries.push({ id: entry.id, draft, previous: entry.previous });
      if (entry.id === stopAtId) break;
    } catch { incomplete = true; }
    if (entry.previous !== null && (typeof entry.previous !== "string" || !uuid.test(entry.previous))) {
      incomplete = true;
      break;
    }
    pointer = entry.previous;
  }
  return { entries, incomplete };
}

export function parseSnapshot(value: unknown, d: Draft): Snapshot {
  const s = value as Snapshot;
  if (!s || typeof s.id !== "string" || !uuid.test(s.id) || s.lockerId !== d.terms.lockerId ||
      Date.parse(s.startTime) !== Date.parse(d.terms.startTime) ||
      Date.parse(s.endTime) !== Date.parse(d.terms.endTime) ||
      ![s.expiresAt, s.serverNow].every(v => typeof v === "string" && Number.isFinite(Date.parse(v))) ||
      typeof s.status !== "string" || typeof s.paymentState !== "string" ||
      !Number.isSafeInteger(s.amount) || s.amount < 0 || typeof s.currency !== "string" ||
      typeof s.hasPayment !== "boolean" || typeof s.reconciliationRequired !== "boolean") throw Error("Unexpected server receipt");
  if (s.canPay !== undefined && typeof s.canPay !== "boolean") throw Error("Unexpected payment eligibility");
  if (s.locker !== undefined && (!s.locker || typeof s.locker.code !== "string" ||
      typeof s.locker.location !== "string" ||
      (s.locker.displayName != null && typeof s.locker.displayName !== "string"))) throw Error("Unexpected locker details");
  return s;
}
export class OwnedRequestError extends Error {
  readonly status: number;
  constructor(status: number) {
    super(`Request not confirmed (HTTP ${status})`);
    this.status = status;
  }
}
export class HoldRejected extends Error {
  constructor() { super("This locker is no longer available. Choose another time."); }
}

export async function submitHold<T>(firstAttempt: boolean, create: () => Promise<T>, clear?: () => Promise<void>) {
  try {
    return await create();
  } catch (error) {
    // A later rejection cannot disprove a commit from an earlier ambiguous attempt.
    if (firstAttempt && error instanceof HoldRejected) await clear?.();
    throw error;
  }
}

export async function ownedRequest<T>(
  base: string, draft: Draft, path: string, decode: (value: unknown) => T,
  request: typeof fetch, options: { body?: object; key?: string; missing?: boolean; prototypeInvite?: string; ownerToken?: string } = {},
) {
  const origin = base.replace(/\/$/, "");
  if (!trustedRemote(origin) && origin !== localBase) throw Error("Trusted API configuration required");
  if (!path.startsWith("/") || path.startsWith("//") || path.includes("\\"))
    throw Error("Invalid owned route");
  if (trustedRemote(origin) && draft.terms.lockerId !== physicalId) throw Error("Invalid staging reservation");
  parseDraft(JSON.stringify(draft));
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const response = await request(origin + path, {
      method: options.body === undefined ? "GET" : "POST",
      headers: {
        Authorization: options.ownerToken && trustedRemote(origin)
          ? `LockerOwner ${options.ownerToken}.${draft.token}`
          : options.prototypeInvite && trustedRemote(origin) && path === "/public/reservations/hold"
            ? `LockerPrototype ${draft.token}.${options.prototypeInvite}` : `Bearer ${draft.token}`,
        "Content-Type": "application/json",
        ...(options.key ? { "Idempotency-Key": options.key } : {}),
      },
      credentials: "omit", redirect: "error", signal: controller.signal,
      ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
    });
    if (response.status === 404 && options.missing) return null;
    if ([400, 404].includes(response.status) && path === "/public/reservations/hold") {
      const rejection = await response.json().catch(() => null);
      if (rejection?.statusCode === response.status &&
          (response.status === 400
            ? ["Locker is inactive", "Locker is already reserved for that time range"].includes(rejection.message)
            : rejection.message === `Locker ${draft.terms.lockerId} not found`))
        throw new HoldRejected();
    }
    if (!response.ok) throw new OwnedRequestError(response.status);
    return decode(await response.json());
  } finally { clearTimeout(timer); }
}

export function holdRequest(base: string, draft: Draft, operation: "create" | "recover" | "cancel", id?: string, request = fetch, prototypeInvite?: string, ownerToken?: string) {
  if (operation === "cancel" && (!id || !uuid.test(id))) throw Error("Invalid reservation");
  const route = operation === "create" ? "hold" : operation === "recover" ? "recovery" : `${id}/cancel`;
  return ownedRequest(base, draft, `/public/reservations/${route}`,
    (value) => parseSnapshot(value, draft), request, {
      key: draft.key,
      missing: operation === "recover",
      prototypeInvite,
      ownerToken: operation === "create" ? ownerToken : undefined,
      ...(operation === "create" ? { body: draft.terms } : operation === "cancel" ? { body: {} } : {}),
    });
}
