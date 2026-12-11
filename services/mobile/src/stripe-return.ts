export const stripeReturnURL = "lockerreserve://stripe-redirect";

export function isStripeReturn(url: string | null | undefined): url is string {
  return !!url && (url === stripeReturnURL || url.startsWith(stripeReturnURL + "?"));
}
