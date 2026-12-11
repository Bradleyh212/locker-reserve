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
  receipt: () => Promise<Sample>, checks: () => Promise<T>, publish: (sample: Sample) => void,
) {
  const [reservation, access] = await Promise.all([
    receipt().then(sample => { publish(sample); return sample; }),
    checks(),
  ]);
  return { reservation, access };
}
