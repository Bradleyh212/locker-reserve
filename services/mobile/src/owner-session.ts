import { fetch as expoFetch } from "expo/fetch";
import * as Crypto from "expo-crypto";
import * as SecureStore from "expo-secure-store";
import { useEffect, useSyncExternalStore } from "react";
import { AppState, Platform } from "react-native";
import { stagingCheckout, tokenFromBytes } from "./live-hold-contract";

const key = "lockerreserve.staging.owner.v1";
const options = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };
const validToken = (value: unknown): value is string => typeof value === "string" && /^[A-Za-z0-9_-]{43}$/.test(value);
type Saved = { refreshToken: string; nextRefreshToken?: string; logoutPending?: true };
type Session = { accessToken: string; refreshToken: string; sessionMs: number };
type Status = "signed-out" | "restoring" | "signed-in" | "offline" | "logout-pending";
type State = { status: Status; token?: string; expiresAt?: number };
let state: State = { status: "signed-out" };
const listeners = new Set<() => void>();
let queue: Promise<unknown> = Promise.resolve();
let renewal: Promise<void> | undefined;
let shuttingDown = false;

const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
};
const snapshot = () => state;
const publish = (value: State) => {
  state = value;
  listeners.forEach(fn => fn());
};
const origin = () => (process.env.EXPO_PUBLIC_API_BASE_URL ?? "").replace(/\/$/, "");
export const ownerSessionConfigured = () => stagingCheckout(origin(), Platform.OS);

function serialize<T>(action: () => Promise<T>): Promise<T> {
  const next = queue.then(action);
  queue = next.catch(() => {});
  return next;
}

async function readSaved(): Promise<Saved | null> {
  const raw = await SecureStore.getItemAsync(key, options);
  if (!raw) return null;
  const data: Saved = JSON.parse(raw);
  if (!validToken(data.refreshToken) ||
      (data.nextRefreshToken !== undefined && !validToken(data.nextRefreshToken)) ||
      (data.logoutPending !== undefined && data.logoutPending !== true))
    throw Error("Saved owner session is unavailable");
  return data;
}

async function post(operation: "login" | "renew" | "logout", body: object) {
  if (!ownerSessionConfigured()) throw Error("Owner sign-in requires a trusted native API");
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);
  try {
    const response = await expoFetch(origin() + "/v1/owner/session/" + operation, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body), credentials: "omit", redirect: "error",
      signal: controller.signal,
    });
    const data = response.ok && operation !== "logout" ? await response.json() as Session : undefined;
    return { status: response.status, ok: response.ok, data };
  } finally { clearTimeout(timer); }
}

async function install(value: Session | undefined, startedAt: number, recoverable = false) {
  if (!value || !validToken(value.accessToken) || !validToken(value.refreshToken) ||
      !Number.isSafeInteger(value.sessionMs) || value.sessionMs <= 0 || value.sessionMs > 900000)
    throw Error("Unexpected owner session");
  try {
    await SecureStore.setItemAsync(key, JSON.stringify({ refreshToken: value.refreshToken }), options);
  } catch {
    // A renewal already has its successor in Keychain and can retry after a write failure.
    if (!recoverable) await post("logout", { refreshToken: value.refreshToken }).catch(() => {});
    throw Error("Secure owner storage is unavailable");
  }
  if (!shuttingDown) publish({ status: "signed-in", token: value.accessToken, expiresAt: startedAt + value.sessionMs });
}

export function ownerAccessToken() {
  return state.expiresAt && performance.now() < state.expiresAt ? state.token : undefined;
}

export const useOwnerSession = () => useSyncExternalStore(subscribe, snapshot);

export function ownerSignIn(credential: string) {
  return serialize(async () => {
    if (shuttingDown) throw Error("Finish signing out first");
    if (!validToken(credential)) throw Error("Enter the operator-issued owner credential.");
    if (await readSaved()) throw Error("Sign out of the saved session before signing in.");
    const startedAt = performance.now();
    const response = await post("login", { credential });
    if (!response.ok) throw Error(response.status === 401
      ? "Owner sign-in failed." : "Owner sign-in is temporarily unavailable.");
    await install(response.data, startedAt);
  });
}

async function revoke(saved: Saved) {
  const result = await post("logout", {
    refreshToken: saved.refreshToken, nextRefreshToken: saved.nextRefreshToken,
  });
  if (!result.ok) throw Error("Server sign-out is pending.");
  await SecureStore.deleteItemAsync(key, options);
  publish({ status: "signed-out" });
}

export async function ownerSignOut() {
  shuttingDown = true;
  publish({ status: "logout-pending" });
  try {
    await serialize(async () => {
      const saved = await readSaved();
      if (!saved) {
        publish({ status: "signed-out" });
        return;
      }
      await SecureStore.setItemAsync(key, JSON.stringify({ ...saved, logoutPending: true }), options)
        .catch(() => {}); // Still try immediate server revocation if secure storage is temporarily locked.
      await revoke(saved);
    });
  } finally { shuttingDown = false; }
}

export function restoreOwnerSession(force = false) {
  if (!ownerSessionConfigured() || shuttingDown) return Promise.resolve();
  if (renewal) return renewal;
  if (!force && ownerAccessToken() && state.expiresAt! - performance.now() > 60000) return Promise.resolve();
  if (force) publish({ status: "restoring" });
  renewal = serialize(async () => {
    if (shuttingDown) return;
    let pendingLogout = false;
    try {
      const saved = await readSaved();
      if (!saved) {
        publish({ status: "signed-out" });
        return;
      }
      pendingLogout = saved.logoutPending === true;
      if (pendingLogout) {
        await revoke(saved);
        return;
      }
      if (!ownerAccessToken()) publish({ status: "restoring" });
      const nextRefreshToken = saved.nextRefreshToken ??
        tokenFromBytes(await Crypto.getRandomBytesAsync(32));
      if (!saved.nextRefreshToken)
        await SecureStore.setItemAsync(key, JSON.stringify({ ...saved, nextRefreshToken }), options);
      const startedAt = performance.now();
      const response = await post("renew", { refreshToken: saved.refreshToken, nextRefreshToken });
      if (response.status === 401) {
        await SecureStore.deleteItemAsync(key, options);
        if (!shuttingDown) publish({ status: "signed-out" });
        return;
      }
      if (!response.ok || response.data?.refreshToken !== nextRefreshToken)
        throw Error("Owner session verification unavailable");
      await install(response.data, startedAt, true);
    } catch {
      if (!shuttingDown) {
        publish(pendingLogout ? { status: "logout-pending" } : { status: "offline" });
      }
    }
  }).finally(() => { renewal = undefined; });
  return renewal;
}

export function useRestoreOwnerSession() {
  useEffect(() => {
    if (!ownerSessionConfigured()) return;
    const restore = () => {
      if (AppState.currentState === "active") void restoreOwnerSession();
    };
    void restoreOwnerSession();
    const timer = setInterval(() => {
      if (state.status !== "signed-out") restore();
    }, 20000);
    const subscription = AppState.addEventListener("change", restore);
    return () => { clearInterval(timer); subscription.remove(); };
  }, []);
}
