export const paymentSheetAvailable = false;
export const preparePaymentSheet = async (_secret: string) => false;
export const showPaymentSheet = async (): Promise<"returned" | "cancelled" | "failed"> => "failed";
export function useStripeReturn() {}
