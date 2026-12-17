import { liveReservationStatus } from "./live-checkout-state.ts";
import { physicalId, type ArchivedReceipt, type Draft, type Snapshot } from "./live-hold-contract.ts";

// The shortcut has no locker or reservation parameter. Only the owned recovery
// endpoint can identify a candidate. My Locker must still read fresh access.
export async function findShortcutReservation(
  draft: Draft | null,
  history: { entries: ArchivedReceipt[]; incomplete: boolean },
  recover: (draft: Draft) => Promise<Snapshot | null>,
  current: () => boolean,
) {
  if (history.incomplete) throw Error("Incomplete reservation history");
  const entries: { draft: Draft; id?: string }[] = draft ? [{ draft }, ...history.entries] : history.entries;
  let selected: string | undefined;
  let serverNow = -Infinity;
  for (const entry of entries) {
    if (!current()) return;
    // Once the server clock is known, avoid requesting expired archive entries.
    if (Date.parse(entry.draft.terms.endTime) <= serverNow) continue;
    const value = await recover(entry.draft);
    if (!value || (entry.id && entry.id !== value.id) || value.lockerId !== physicalId)
      throw Error("Unverified reservation");
    serverNow = Date.parse(value.serverNow);
    if (liveReservationStatus(value, serverNow) !== "active") continue;
    if (selected && selected !== value.id) throw Error("Multiple active reservations");
    selected = value.id;
  }
  return current() ? selected : undefined;
}

export type ReviewGate = { valid: () => boolean; markDispatched: (savedKey: string) => void };
export type ReviewPhase = "ready" | "sending" | "not-sent" | { tracking: string };

// A review is never a credential. It can only further restrict digital.unlock.
export function createReview(remainingMs: number, now: () => number) {
  const deadline = now() + Math.min(remainingMs, 60_000);
  let cancelled = false;
  let dismissed = false;
  let phase: ReviewPhase = "ready";
  const valid = () => !cancelled && now() < deadline;
  return {
    valid,
    remaining: () => Math.max(0, deadline - now()),
    phase: () => phase,
    claimed: () => phase !== "ready",
    busy: () => phase === "sending",
    // Expiry or backgrounding still invalidates the pre-POST check.
    cancel() { cancelled = true; },
    dismiss(rendered: ReviewPhase) {
      // A queued Cancel or Back must not become Done after a fast response.
      if (dismissed || phase === "sending" || phase !== rendered) return false;
      dismissed = true;
      cancelled = true;
      return true;
    },
    async confirm(send: (gate: ReviewGate) => Promise<void>,
      update: (phase: ReviewPhase) => void) {
      if (phase !== "ready" || !valid()) return;
      // Claim before React renders or any asynchronous preparation begins.
      phase = "sending";
      update(phase);
      let key: string | undefined;
      try {
        await send({ valid, markDispatched: savedKey => { key = savedKey; } });
      } catch {
        // A rejected POST can still have reached the device. Keep its key.
      }
      phase = key ? { tracking: key } : "not-sent";
      update(phase);
    },
  };
}
export type Review = ReturnType<typeof createReview>;
