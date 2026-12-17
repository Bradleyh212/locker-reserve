import { requireOptionalNativeModule, type EventEmitter } from "expo";
import { router } from "expo-router";
import { useEffect } from "react";
import { AppState, Platform } from "react-native";
import { createReview, type Review } from "./shortcut-review";

type Bridge = EventEmitter<{ onReview: () => void }> & { take(): Promise<number> };
const bridge = Platform.OS === "ios" ? requireOptionalNativeModule<Bridge>("LockerShortcut") : null;
let sequence = 0;
let current: Review | undefined;

// The sequence only separates navigation entries. A URL cannot create a review.
export function getReview(sequenceParam: string) {
  return sequenceParam === String(sequence) ? current : undefined;
}

export function useLockerShortcut() {
  useEffect(() => {
    if (!bridge) return;
    const native = bridge;
    let generation = 0;
    async function receive() {
      if (AppState.currentState !== "active") return;
      const version = generation;
      const start = performance.now();
      const remaining = await native.take().catch(() => 0);
      if (version !== generation || AppState.currentState !== "active" || !(remaining > 0)) return;
      const review = createReview(remaining - (performance.now() - start), () => performance.now());
      if (!review.valid() || current?.busy()) return;
      current?.cancel();
      current = review;
      router.push({ pathname: "/my-locker", params: { review: String(++sequence) } });
    }
    const wake = native.addListener("onReview", receive);
    const changes = AppState.addEventListener("change", state => {
      if (state === "active") void receive();
      else { generation++; current?.cancel(); }
    });
    void receive();
    return () => {
      generation++;
      current?.cancel();
      changes.remove();
      wake.remove();
    };
  }, []);
}
