import { isStripeReturn } from "../src/stripe-return";

export function redirectSystemPath({ path, initial }: { path: string; initial: boolean }) {
  // The root Linking listener gives Stripe the raw URL. Navigation needs no query data.
  return isStripeReturn(path) ? (initial ? "/live-reservation" : null) : path;
}
