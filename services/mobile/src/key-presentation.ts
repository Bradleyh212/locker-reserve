import type { Draft } from "./live-hold-contract.ts";
import type { Sample } from "./live-payment.ts";

// One in-memory presentation, shared only across navigation on this installation.
let last: Sample | undefined;
export function rememberPresentation(sample: Sample) {
  last = sample;
}
export function presentationFor(id?: string) {
  return id && last?.value.id === id ? last : undefined;
}

// Publish the owned receipt independently. Access can only be consumed after both reads finish.
export async function readKeyParts<T>(
  receipt: () => Promise<Sample | null>, checks: () => Promise<T>, publish: (sample: Sample) => void,
) {
  const pendingChecks = checks();
  const reservation = await receipt();
  if (!reservation) return { reservation: null, access: null };
  publish(reservation);
  return { reservation, access: await pendingChecks };
}


export async function readCurrentThenArchived<T>(
  current: () => Promise<Draft | null>,
  archived: () => Promise<Draft | null>,
  read: (draft: Draft) => Promise<T | null>,
) {
  const draft = await current().catch(() => null);
  if (draft) {
    const value = await read(draft);
    if (value !== null) return value;
  }
  const saved = await archived();
  return saved ? read(saved) : null;
}
