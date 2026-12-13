import { useCallback, useEffect, useState } from "react";
import { fetch as expoFetch } from "expo/fetch";
import { AppState } from "react-native";
import { liveCheckoutConfigured, loadDraft, requestHold } from "./live-hold-storage";
import { holdRemaining } from "./live-checkout-state";
import { OwnedRequestError, physicalId, type Snapshot } from "./live-hold-contract";
import { useSlotValidity } from "./slot-validity";
import { hour, ownedPendingHold, readAvailability, type Locker, type Mode, type Slot } from "./model";

import { restoreOwnerSession, useOwnerSession } from "./owner-session";
import { canEnterPrototypeInvite, usePrototypeInvite } from "./prototype-invite";

type Observation = {
  key: string;
  rows?: Locker[];
  complete?: boolean;
  owned?: Snapshot;
  observedAt: number;
  receiptObservedAt?: number;
  error?: string;
};
const listeners = new Set<() => void>();

export function invalidateLiveAvailability() {
  listeners.forEach((refresh) => refresh());
}

export function useLiveAvailability(mode: Mode, slot: Slot) {
  const invite = usePrototypeInvite();
  const { token } = useOwnerSession();
  const valid = useSlotValidity(slot);
  const [sample, setSample] = useState<Observation>();
  const [revision, revise] = useState(0);
  const refresh = useCallback(() => revise((n) => n + 1), []);
  const [prototypeGrant, setPrototypeGrant] = useState<{ revision: number; expiry: number }>();
  const [authorization, setAuthorization] = useState({ invite, token, revision: 0 });
  if (authorization.invite !== invite || authorization.token !== token)
    setAuthorization({ invite, token, revision: authorization.revision + 1 });
  const key = [authorization.revision, mode, slot.start, slot.hours, slot.immediate, valid, revision].join(":");

  useEffect(() => {
    if (mode !== "live" || !valid || slot.immediate) return;
    let stopped = false;
    let controller: AbortController | undefined;

    async function read() {
      if (controller || stopped || AppState.currentState === "background" || AppState.currentState === "inactive") return;
      const request = new AbortController();
      controller = request;
      const observedAt = performance.now();
      const timeout = setTimeout(() => request.abort(), 10000);
      try {
        const { rows, complete, prototypeVisibilityMs } = await readAvailability(process.env.EXPO_PUBLIC_API_BASE_URL ?? "", slot, request.signal, expoFetch, invite, token);
        clearTimeout(timeout);
        if (stopped) return;
        if (request.signal.aborted) throw Error("Availability request timed out.");
        const expiry = observedAt + (prototypeVisibilityMs ?? 0);
        setPrototypeGrant(expiry > performance.now() && rows.some(row => row.id === physicalId)
          ? { revision: authorization.revision, expiry } : undefined);
        setSample((previous) => {
          const keep = previous?.key === key && previous.owned &&
            rows.some((row) => row.id === previous.owned?.lockerId && !row.available);
          return { key, rows, complete, observedAt, ...(keep ? { owned: previous.owned, receiptObservedAt: previous.receiptObservedAt } : {}) };
        });
        if (!liveCheckoutConfigured()) return;
        const draft = await loadDraft().catch(() => null);
        if (!draft || (complete && rows.some((row) => row.id === draft.terms.lockerId && row.available)) ||
          Date.parse(draft.terms.startTime) >= slot.start + slot.hours * hour ||
          Date.parse(draft.terms.endTime) <= slot.start) return;
        const receiptObservedAt = performance.now();
        const receipt = await requestHold(draft, "recover").catch(() => null);
        if (!stopped) {
          const owned = receipt && ownedPendingHold(receipt, slot, receiptObservedAt, performance.now()) ? receipt : undefined;
          const inventory = owned?.locker && !rows.some((row) => row.id === owned.lockerId)
            ? [...rows, { ...owned.locker, id: owned.lockerId, available: false }] : rows;
          setSample({ key, rows: inventory, complete, owned, observedAt, receiptObservedAt });
        }
      } catch (error) {
        if (!stopped && token && error instanceof OwnedRequestError && error.status === 401) {
          setPrototypeGrant(undefined);
          void restoreOwnerSession(true);
        }
        if (!stopped)
          setSample({ key, observedAt, error: request.signal.aborted ? "Availability request timed out." :
            error instanceof Error ? error.message : "Availability is temporarily unavailable." });
      } finally { clearTimeout(timeout); controller = undefined; }
    }

    listeners.add(refresh);
    const foreground = AppState.addEventListener("change", refresh);
    void read();
    const timer = setInterval(() => void read(), 8000);
    return () => {
      stopped = true;
      controller?.abort();
      clearInterval(timer);
      foreground.remove();
      listeners.delete(refresh);
    };
  }, [authorization.revision, invite, key, mode, refresh, slot, token, valid]);

  useEffect(() => {
    if (!prototypeGrant) return;
    const delay = Math.min(2147483647, Math.max(0, Math.ceil(prototypeGrant.expiry - performance.now())));
    const timer = setTimeout(() => setPrototypeGrant(undefined), delay);
    return () => clearTimeout(timer);
  }, [prototypeGrant]);

  const current = sample?.key === key ? sample : undefined;
  useEffect(() => {
    if (!current?.owned || current.receiptObservedAt === undefined) return;
    const timer = setTimeout(refresh, holdRemaining(current.owned, current.receiptObservedAt, performance.now()));
    return () => clearTimeout(timer);
  }, [current, refresh]);
  useEffect(() => {
    if (!current?.rows) return;
    const timer = setTimeout(() => {
      // A failed or stalled refresh must not leave an old green status visible.
      revise((n) => n + 1);
    }, Math.max(0, current.observedAt + 12000 - performance.now()));
    return () => clearTimeout(timer);
  }, [current]);
  const prototypeVisible = !!prototypeGrant && prototypeGrant.revision === authorization.revision;
  const rows = (current?.rows ?? []).filter(row =>
    !canEnterPrototypeInvite() || row.id !== physicalId || prototypeVisible || current?.owned?.lockerId === row.id);
  return { discoveryKey: prototypeVisible ? key : null, prototypeVisible, rows, known: !!current?.rows, complete: current?.complete === true, owned: current?.owned, error: current?.error, loading: valid && !current, refresh };
}
