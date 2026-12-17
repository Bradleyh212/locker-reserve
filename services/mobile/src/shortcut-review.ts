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

// A review is never a credential. It can only further restrict digital.unlock.
// Claim synchronously on tap, and check validity again after the UUID write.
export function createReview(remainingMs: number, now: () => number) {
  const deadline = now() + Math.min(remainingMs, 60_000);
  let cancelled = false;
  let claimed = false;
  const valid = () => !cancelled && now() < deadline;
  return {
    valid,
    remaining: () => Math.max(0, deadline - now()),
    claimed: () => claimed,
    cancel() { cancelled = true; },
    confirm(send: (stillValid: () => boolean) => void) {
      if (claimed || !valid()) return;
      claimed = true;
      send(valid);
    },
  };
}
export type Review = ReturnType<typeof createReview>;
