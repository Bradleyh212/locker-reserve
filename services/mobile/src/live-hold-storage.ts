import { ownerAccessToken, restoreOwnerSession } from "./owner-session";
import { prototypeInvite } from "./prototype-invite";
import { clearableReceipt } from "./live-checkout-state";
import { fetch as expoFetch } from "expo/fetch";
import { Platform } from "react-native";
import * as Crypto from "expo-crypto";
import * as SecureStore from "expo-secure-store";
import { holdRequest, ownedRequest, OwnedRequestError, parseDraft, readReceiptArchive, stagingCheckout, physicalId, localBase, uuid, submitHold, tokenFromBytes, validTerms, type ArchivedReceipt, type Draft, type Terms, type Snapshot } from "./live-hold-contract";

function storageKey() {
  return base().replace(/\/$/, "") === localBase
    ? "lockerreserve.local.hold.v1"
    : "lockerreserve.staging.hold.v1";
}
const options = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };
let busy = false;
export async function exclusive<T>(work: () => Promise<T>): Promise<T> {
  if (busy) throw Error("Another reservation operation is running");
  busy = true;
  try { return await work(); } finally { busy = false; }
}
export function liveCheckoutConfigured() {
  return stagingCheckout(process.env.EXPO_PUBLIC_API_BASE_URL ?? "", Platform.OS) || localCustomerAccess();
}
export function localCustomerAccess() {
  return __DEV__ && Platform.OS !== "web" &&
    (process.env.EXPO_PUBLIC_API_BASE_URL ?? "").replace(/\/$/, "") === localBase;
}
export function liveTestLockerConfigured() {
  const id = process.env.EXPO_PUBLIC_TEST_LOCKER_ID ?? "";
  return liveCheckoutConfigured() && (localCustomerAccess() ? uuid.test(id) : id === physicalId);
}
function base() {
  const configured = process.env.EXPO_PUBLIC_API_BASE_URL ?? "";
  if (!liveCheckoutConfigured()) throw Error("Staging API configuration required");
  return configured;
}
export async function loadDraft() {
  base();
  if (!await SecureStore.isAvailableAsync()) throw Error("Secure storage is unavailable");
  const raw = await SecureStore.getItemAsync(storageKey(), options);
  return raw === null ? null : parseDraft(raw);
}
async function prepareDraft(terms: Terms): Promise<Draft> {
  if (!validTerms(terms) || Date.parse(terms.startTime) <= Date.now()) throw Error("Select a future reservation window");
  if (await loadDraft()) throw Error("Recover the existing reservation first");
  const d = { terms, key: Crypto.randomUUID(), token: tokenFromBytes(await Crypto.getRandomBytesAsync(32)) };
  const raw = JSON.stringify(d);
  await SecureStore.setItemAsync(storageKey(), raw, options);
  if (await SecureStore.getItemAsync(storageKey(), options) !== raw) throw Error("Receipt storage could not be verified");
  return d;
}
export function requestHold(d: Draft, operation: "create" | "recover" | "cancel", id?: string) {
  const ownerToken = operation === "create" ? ownerAccessToken() : undefined;
  return holdRequest(base(), d, operation, id, expoFetch, prototypeInvite(), ownerToken).catch(error => {
    if (ownerToken && error instanceof OwnedRequestError && error.status === 401) void restoreOwnerSession(true);
    throw error;
  });
}
// Only explicitly clear a freshly recovered terminal, unpaid, unbound receipt.
export async function discardTerminal(d: Draft, s: Snapshot) {
  const stored = await loadDraft();
  if (!stored || stored.key !== d.key || stored.token !== d.token) throw Error("Receipt changed");
  const current = await requestHold(d, "recover");
  if (!current || current.id !== s.id || !clearableReceipt(current)) throw Error("Receipt must be retained");
  await SecureStore.deleteItemAsync(storageKey(), options);
}


async function archiveReceipt(draft: Draft, id: string) {
  const index = storageKey() + ".history";
  const head = await SecureStore.getItemAsync(index, options);
  if (head !== null && !uuid.test(head)) throw Error("Invalid reservation history");
  if (head !== draft.key) {
    const entry: ArchivedReceipt = { draft, id, previous: head };
    const raw = JSON.stringify(entry);
    await SecureStore.setItemAsync(index + "." + draft.key, raw, options);
    if (await SecureStore.getItemAsync(index + "." + draft.key, options) !== raw)
      throw Error("Reservation history could not be verified");
    await SecureStore.setItemAsync(index, draft.key, options);
    if (await SecureStore.getItemAsync(index, options) !== draft.key)
      throw Error("Reservation history could not be verified");
  }
  const lookup = index + ".by-id." + id;
  const rawDraft = JSON.stringify(draft);
  await SecureStore.setItemAsync(lookup, rawDraft, options);
  if (await SecureStore.getItemAsync(lookup, options) !== rawDraft)
    throw Error("Reservation lookup could not be verified");
  await SecureStore.deleteItemAsync(storageKey(), options);
}

export async function loadArchivedReceipts(stopAtId?: string) {
  const index = storageKey() + ".history";
  const head = await SecureStore.getItemAsync(index, options);
  return readReceiptArchive(head, key => SecureStore.getItemAsync(index + "." + key, options), stopAtId);
}

export async function loadArchivedDraft(id: string) {
  if (!uuid.test(id)) return null;
  try {
    const raw = await SecureStore.getItemAsync(storageKey() + ".history.by-id." + id, options);
    if (raw) return parseDraft(raw);
  } catch { /* Fall back to the original linked archive. */ }
  const { entries } = await loadArchivedReceipts(id);
  return entries.find(entry => entry.id === id)?.draft ?? null;
}

export async function beginLiveCheckout(terms?: Terms) {
  return exclusive(async () => {
    if (terms && (!liveTestLockerConfigured() || terms.lockerId !== process.env.EXPO_PUBLIC_TEST_LOCKER_ID || !validTerms(terms) || Date.parse(terms.startTime) <= Date.now()))
      throw Error("Choose a future reservation time.");
    const previous = await loadDraft();
    if (previous) {
      const current = await requestHold(previous, "recover");
      if (!terms) {
        if (current) return current;
        if (Date.parse(previous.terms.startTime) <= Date.now())
          throw Error("The saved reservation window has started.");
        return submitHold(false, () => requestHold(previous, "create"));
      }
      if (!current) return current;
      const sameTerms = terms.lockerId === previous.terms.lockerId &&
        terms.startTime === previous.terms.startTime && terms.endTime === previous.terms.endTime;
      const confirmed = current.status === "CONFIRMED" && current.hasPayment &&
        current.paymentState === "SUCCEEDED" && !current.reconciliationRequired;
      const terminal = clearableReceipt(current) ||
        (["CANCELLED", "CANCELED", "EXPIRED"].includes(current.status) &&
          current.paymentState === "CANCELED" && !current.reconciliationRequired);
      if (terminal || (confirmed && !sameTerms)) await archiveReceipt(previous, current.id);
      else return current;
    }
    if (!terms) return null;
    const saved = await prepareDraft(terms);
    return submitHold(true, () => requestHold(saved, "create"), async () => {
      const stored = await loadDraft();
      if (stored?.key === saved.key && stored.token === saved.token)
        await SecureStore.deleteItemAsync(storageKey(), options);
    });
  });
}

export function liveCheckoutTerms(lockerId: string | undefined, slot: { start: number; hours: number; immediate?: boolean }, now = Date.now()): Terms | null {
  const end = slot.start + slot.hours * 3600000;
  if (!liveTestLockerConfigured() || !lockerId || lockerId !== process.env.EXPO_PUBLIC_TEST_LOCKER_ID || slot.immediate ||
      slot.start <= now || ![1, 2, 4].includes(slot.hours) ||
      ![slot.start, end].every(ms => Number.isFinite(new Date(ms).getTime()))) return null;
  return { lockerId, startTime: new Date(slot.start).toISOString(), endTime: new Date(end).toISOString() };
}


export function requestOwned<T>(
  draft: Draft, path: string, decode: (value: unknown) => T,
  options?: { body?: object; key?: string; missing?: boolean },
) {
  const ownerToken = path.endsWith("/access") || (options?.body && path.endsWith("/unlock-requests"))
    ? ownerAccessToken() : undefined;
  return ownedRequest(base(), draft, path, decode, expoFetch, { ...options, ownerToken }).catch(error => {
    if (ownerToken && error instanceof OwnedRequestError && error.status === 401)
      void restoreOwnerSession(true);
    throw error;
  });
}

function unlockStorageKey(reservation: string) {
  if (!uuid.test(reservation)) throw Error("Invalid reservation");
  return `${storageKey()}.unlock.${reservation}`;
}
export async function loadUnlockKey(reservation: string) {
  const key = await SecureStore.getItemAsync(unlockStorageKey(reservation), options);
  if (key !== null && !uuid.test(key)) throw Error("Invalid unlock receipt");
  return key;
}
export async function saveUnlockKey(reservation: string) {
  const key = Crypto.randomUUID();
  await SecureStore.setItemAsync(unlockStorageKey(reservation), key, options);
  if (await loadUnlockKey(reservation) !== key) throw Error("Unlock receipt storage could not be verified");
  return key;
}
