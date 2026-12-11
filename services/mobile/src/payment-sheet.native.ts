import { handleURLCallback, initPaymentSheet, initStripe, presentPaymentSheet } from "@stripe/stripe-react-native";
import { Linking } from "react-native";
import { useEffect } from "react";
import { stripeReturnURL, isStripeReturn } from "./stripe-return";

const key = process.env.EXPO_PUBLIC_STRIPE_PUBLISHABLE_KEY ?? "";
export const paymentSheetAvailable = /^pk_test_[a-zA-Z0-9]+$/.test(key);

export function useStripeReturn() {
  useEffect(() => {
    if (!paymentSheetAvailable) return;
    const callback = (url: string | null | undefined) => {
      if (isStripeReturn(url))
        void handleURLCallback(url).catch(() => {});
    };
    const listener = Linking.addEventListener("url", ({ url }) => callback(url));
    void Linking.getInitialURL().then(callback).catch(() => {});
    return () => listener.remove();
  }, []);
}

export async function preparePaymentSheet(secret: string) {
  if (!paymentSheetAvailable) return false;
  await initStripe({ publishableKey: key, urlScheme: "lockerreserve" });
  const { error } = await initPaymentSheet({
    merchantDisplayName: "LockerReserve",
    paymentIntentClientSecret: secret,
    returnURL: stripeReturnURL,
    allowsDelayedPaymentMethods: false,
  });
  return !error;
}

export async function showPaymentSheet() {
  const { error } = await presentPaymentSheet();
  if (!error) return "returned" as const;
  return error.code === "Canceled" ? "cancelled" as const : "failed" as const;
}
