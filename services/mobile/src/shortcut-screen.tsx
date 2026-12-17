import { AppState } from "react-native";
import { router, useFocusEffect } from "expo-router";
import { useCallback, useState, type ReactNode } from "react";
import { loadArchivedReceipts, loadDraft, requestHold } from "./live-hold-storage";
import { getReview } from "./locker-shortcut";
import { ownerSessionConfigured, restoreOwnerSession } from "./owner-session";
import { findShortcutReservation, type Review } from "./shortcut-review";
import { Button, Copy, Heading, Page } from "./ui";

export function ShortcutScreen({ sequence, children }: {
  sequence: string;
  children: (id: string, review: Review) => ReactNode;
}) {
  const [review] = useState(() => getReview(sequence));
  const [expired, setExpired] = useState(false);
  const [id, setId] = useState<string>();
  const [message, setMessage] = useState("Checking your live reservations…");
  useFocusEffect(useCallback(() => {
    if (!review?.valid() || !ownerSessionConfigured()) {
      setMessage("Start a new request with Siri on a configured iPhone.");
      return;
    }
    let alive = true;
    const expire = () => {
      review.cancel();
      if (!review.claimed()) setExpired(true);
    };
    const timer = setTimeout(expire, Math.ceil(review.remaining()));
    const changes = AppState.addEventListener("change", state => {
      if (state !== "active") expire();
    });
    async function resolve(active: Review) {
      try {
        await restoreOwnerSession();
        if (!alive || !active.valid()) return;
        const [draft, history] = await Promise.all([loadDraft(), loadArchivedReceipts()]);
        const target = await findShortcutReservation(draft, history,
          receipt => requestHold(receipt, "recover"), active.valid);
        if (!alive || !active.valid()) return;
        if (target) setId(target);
        else setMessage("No active paid reservation found on this iPhone.");
      } catch {
        if (alive) setMessage("Could not verify a single active locker. Check My reservations.");
      }
    }
    void resolve(review);
    return () => {
      alive = false;
      clearTimeout(timer);
      changes.remove();
      expire();
    };
  }, [review]));

  if (!expired && id && review) return children(id, review);
  return (
    <Page back discoveryNav={false}>
      <Heading>Unlock My Locker</Heading>
      <Copy>{expired ? "Review expired. Start a new request with Siri." : message}</Copy>
      <Button secondary label="Cancel" onPress={() => router.back()} />
    </Page>
  );
}
