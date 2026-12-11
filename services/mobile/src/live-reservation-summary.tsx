import { useCallback, useEffect, useState, type ReactNode } from "react";
import { AppState, Pressable, StyleSheet, Text, View } from "react-native";
import { router, useFocusEffect } from "expo-router";
import { LockKeyhole } from "lucide-react-native";
import { type Snapshot } from "./live-hold-contract";
import { exclusive, loadArchivedReceipts, loadDraft, requestHold } from "./live-hold-storage";
import { holdClock, holdRemaining, reservationLabel, reservationWindowLabel, reservationListPresentation, serverTime, liveReservationStatus } from "./live-checkout-state";
import { c, s } from "./ui";

type State = { kind: "loading" | "empty" | "unknown" } | { kind: "receipt"; value: Snapshot; observedAt: number };
export function useHoldClock() {
  const [now, setNow] = useState(() => ({ monotonic: performance.now(), wall: Date.now() }));
  useEffect(() => {
    const timer = setInterval(() => setNow({ monotonic: performance.now(), wall: Date.now() }), 1000);
    return () => clearInterval(timer);
  }, []);
  return now;
}
type Receipt = { value: Snapshot; observedAt: number };
export function LiveReservationSummary({ renderConfirmed }: {
  renderConfirmed: (value: Snapshot, serverNow: number) => ReactNode;
}) {
  const [state, setState] = useState<State>({ kind: "loading" });
  const [archived, setArchived] = useState<Receipt[]>([]);
  const [historyUnavailable, setHistoryUnavailable] = useState(false);
  const now = useHoldClock();
  useFocusEffect(useCallback(() => {
    let alive = true, running = false;
    async function refresh() {
      if (running || !alive) return;
      running = true;
      setState({ kind: "loading" });
      try {
        const next = await exclusive(async (): Promise<State> => {
          const d = await loadDraft();
          if (!d) return { kind: "empty" };
          const observedAt = performance.now();
          const value = await requestHold(d, "recover");
          return value ? { kind: "receipt", value, observedAt } : { kind: "unknown" };
        });
        if (alive) setState(next);
        const history = await loadArchivedReceipts();
        const receipts: Receipt[] = [];
        let incomplete = false;
        for (const entry of history) {
          if (!alive) return;
          if (next.kind === "receipt" && next.value.id === entry.id) continue;
          try {
            const observedAt = performance.now();
            const value = await requestHold(entry.draft, "recover");
            if (value?.id !== entry.id) incomplete = true;
            else if (liveReservationStatus(value, Date.parse(value.serverNow)) === "unverified") incomplete = true;
            else receipts.push({ value, observedAt });
          } catch { incomplete = true; }
        }
        if (alive) { setArchived(receipts); setHistoryUnavailable(incomplete); }
      } catch { if (alive) { setState({ kind: "unknown" }); setHistoryUnavailable(true); } }
      finally { running = false; }
    }
    void refresh();
    const listener = AppState.addEventListener("change", next => { if (next === "active") void refresh(); });
    return () => { alive = false; listener.remove(); };
  }, []));
  if (state.kind === "loading") return <Text style={styles.note}>Checking live reservations…</Text>;
  const receipt = state.kind === "receipt" ? state : null;
  const snapshot = receipt?.value ?? null;
  const confirmed = [...(receipt ? [receipt] : []), ...archived].flatMap((entry) => {
    const at = serverTime(entry.value, entry.observedAt, now.monotonic);
    const status = liveReservationStatus(entry.value, at);
    return ["active", "upcoming", "expired", "cancelled"].includes(status)
      ? [{ entry, at, status }] : [];
  });
  const currentIsCard = !!receipt && confirmed.some(({ entry }) => entry === receipt);
  const cards = <>
    {["active", "upcoming", "expired", "cancelled"].map((status) => {
      const group = confirmed.filter((item) => item.status === status);
      if (!group.length) return null;
      return <View key={status} style={{ gap: 10 }}>
        {status !== "active" && <Text style={s.heading}>{status === "upcoming" ? "Upcoming" : status === "cancelled" ? "Cancelled" : "Past reservations"}</Text>}
        {group.map(({ entry, at }) => <View key={entry.value.id}>{renderConfirmed(entry.value, at)}</View>)}
      </View>;
    })}
    {historyUnavailable && <Text style={styles.note}>Some reservation history could not be verified.</Text>}
  </>;
  if (state.kind === "empty" || currentIsCard)
    return <>{cards}{!confirmed.length && <Text style={styles.note}>No saved live reservation.</Text>}</>;
  const pending = snapshot?.status === "HOLD";
  const remaining = state.kind === "receipt" && pending ? holdRemaining(state.value, state.observedAt, now.monotonic) : 0;
  const presentation = reservationListPresentation(snapshot, remaining);
  return <View style={{ gap: 10 }}>
    {cards}
    <Text style={s.heading}>{presentation.heading}</Text>
    <View style={s.card}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
        <View style={styles.icon}><LockKeyhole size={24} color={c.red} /></View>
        <View style={{ flex: 1, gap: 4 }}>
          <Text style={s.strong}>{snapshot?.locker?.code ?? "Locker"}</Text><Text style={styles.note}>{snapshot?.locker?.location ?? "Saved reservation"}</Text>
        </View>
      </View>
      {snapshot ? <>
        <Text style={styles.note}>{reservationWindowLabel(snapshot.startTime, snapshot.endTime, now.wall)}</Text>
        <Text style={s.strong}>{reservationLabel(snapshot, remaining)}</Text>
        <Text style={s.strong}>{presentation.past ? "No payment made" : `${(snapshot.amount / 100).toFixed(2)} ${snapshot.currency.toUpperCase()}`}</Text>
        {pending && <Text style={styles.clock}>{remaining > 0 ? `${holdClock(remaining)} hold remaining (est.)` : "Hold deadline reached — verify status"}</Text>}
      </> : <Text style={styles.note}>Reservation status could not be verified. Recover before booking again.</Text>}
      <Pressable accessibilityRole="button" onPress={() => router.push("/live-reservation")} style={[styles.button, presentation.past && styles.pastButton]}>
        <Text style={[styles.buttonText, presentation.past && styles.pastButtonText]}>{presentation.action}</Text>
      </Pressable>
    </View>
  </View>;
}
const styles = StyleSheet.create({
  note: { fontSize: 14, color: c.sub },
  icon: { width: 48, height: 48, borderRadius: 14, backgroundColor: c.rose, alignItems: "center", justifyContent: "center" },
  clock: { fontSize: 15, color: c.red, fontWeight: "600", fontVariant: ["tabular-nums"] },
  button: { minHeight: 48, borderRadius: 26, backgroundColor: c.red, alignItems: "center", justifyContent: "center", padding: 12 },
  pastButton: { backgroundColor: "transparent", borderWidth: StyleSheet.hairlineWidth, borderColor: c.line },
  pastButtonText: { color: c.sub },
  buttonText: { color: "white", fontWeight: "600", fontSize: 16, textAlign: "center" },
});
