import { holdRemaining } from "./live-checkout-state.ts";
import { parseSnapshot, type Draft, type Snapshot } from "./live-hold-contract.ts";

export type Sample = { value: Snapshot; observedAt: number };

export function payable(sample: Sample, now: number) {
  const s = sample.value;
  return s.status === "HOLD" && s.paymentState === "UNPAID" && s.canPay === true &&
    !s.reconciliationRequired && s.amount > 0 && s.currency === "cad" &&
    holdRemaining(s, sample.observedAt, now) > 0;
}

export function sameReceipt(current: Snapshot, previous: Snapshot) {
  return current.id === previous.id && current.amount === previous.amount &&
    current.currency === previous.currency && Date.parse(current.expiresAt) === Date.parse(previous.expiresAt);
}

export function paymentIntent(input: unknown, draft: Draft, expected: Snapshot) {
  const data = input as { reservation: unknown; client_secret: unknown; amount: unknown; currency: unknown };
  const value = parseSnapshot(data?.reservation, draft);
  if (!sameReceipt(value, expected) || data.amount !== value.amount || data.currency !== value.currency)
    throw Error("Payment terms changed");
  if (data.client_secret !== null && (typeof data.client_secret !== "string" ||
      !/^pi_[a-zA-Z0-9]+_secret_[a-zA-Z0-9]+$/.test(data.client_secret)))
    throw Error("Unexpected payment information");
  return { value, secret: data.client_secret };
}

export async function runPayment(
  expected: Snapshot,
  read: () => Promise<Sample>,
  create: () => Promise<{ sample: Sample; secret: string | null }>,
  initialize: (secret: string) => Promise<boolean>,
  present: () => Promise<"returned" | "cancelled" | "failed">,
  now: () => number = () => performance.now(),
) {
  let outcome: "returned" | "cancelled" | "failed" | "unavailable" = "unavailable";
  try {
    const current = await read();
    if (sameReceipt(current.value, expected) && payable(current, now())) {
      const intent = await create();
      if (intent.secret && sameReceipt(intent.sample.value, expected) &&
          payable(intent.sample, now()) && await initialize(intent.secret) &&
          payable(intent.sample, now())) {
        const beforeSheet = await read();
        if (sameReceipt(beforeSheet.value, expected) && payable(beforeSheet, now())) outcome = await present();
      }
    }
  } catch {
    outcome = "failed";
  }
  // This authenticated read is the only source of the final payment state.
  const final = await read();
  if (!sameReceipt(final.value, expected)) throw Error("Reservation terms changed");
  return { final, outcome };
}
