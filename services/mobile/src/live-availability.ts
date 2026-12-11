import { useCallback, useEffect, useState } from "react";
import { AppState, Platform } from "react-native";
import { liveCheckoutConfigured, loadDraft, requestHold } from "./live-hold-storage";
import { holdRemaining } from "./live-checkout-state";
import type { Snapshot } from "./live-hold-contract";
import { useSlotValidity } from "./slot-validity";
import { customerDiscoverable, testLockerId, hour, ownedPendingHold, readAvailability, type Locker, type Mode, type Slot } from "./model";

// The private staging build may list the same enrolled prototype as the native map.
const discoveryConfig = {
  development: __DEV__, platform: Platform.OS,
  base: process.env.EXPO_PUBLIC_API_BASE_URL ?? "", lockerId: testLockerId,
};
export function visibleInDiscovery(locker: Locker) {
  return customerDiscoverable(locker, discoveryConfig);
}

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
  const valid = useSlotValidity(slot);
  const [sample, setSample] = useState<Observation>();
  const [revision, revise] = useState(0);
  const refresh = useCallback(() => revise((n) => n + 1), []);
  const key = [mode, slot.start, slot.hours, slot.immediate, valid, revision].join(":");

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
        const { rows, complete } = await readAvailability(process.env.EXPO_PUBLIC_API_BASE_URL ?? "", slot, request.signal);
        clearTimeout(timeout);
        if (stopped) return;
        if (request.signal.aborted) throw Error("Availability request timed out.");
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
  }, [key, mode, refresh, slot, valid]);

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
  return { rows: current?.rows ?? [], known: !!current?.rows, complete: current?.complete === true, owned: current?.owned, error: current?.error, loading: valid && !current, refresh };
}
