import { useEffect, useState } from "react";
import { AppState } from "react-native";
import { validSlot, type Slot } from "./model";

export function useSlotValidity(slot: Slot) {
  const [, refresh] = useState(0);

  useEffect(() => {
    if (slot.immediate) return;

    const delay = slot.start - Date.now();

    const timer = delay > 0
      ? setTimeout(
          () => refresh((n) => n + 1),
          Math.min(delay + 1, 2147483647)
        )
      : undefined;

    const listener = AppState.addEventListener(
      "change",
      (state) => {
        if (state === "active") refresh((n) => n + 1);
      }
    );

    return () => {
      if (timer !== undefined) clearTimeout(timer);
      listener.remove();
    };
  }, [slot.start, slot.immediate]);

  return validSlot(slot);
}
