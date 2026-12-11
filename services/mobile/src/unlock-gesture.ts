// A responder's lifetime spans renders. A gesture's distance is fixed at touch-down.
export function createUnlockGesture() {
  let distance = 0;
  return {
    start(travel: number) { distance = Math.max(0, travel); },
    progress(dx: number) { return distance ? Math.max(0, Math.min(1, dx / distance)) : 0; },
    cancel() {
      const active = distance > 0;
      distance = 0;
      return active;
    },
    release(dx: number, enabled: boolean) {
      const completed = distance > 0 && enabled && dx >= distance * 0.95;
      distance = 0;
      return completed;
    },
  };
}
