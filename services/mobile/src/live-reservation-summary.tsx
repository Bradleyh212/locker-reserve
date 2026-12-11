import { useCallback, useEffect, useState, type ReactNode } from "react";
import { AppState, Pressable, StyleSheet, Text, View } from "react-native";
import { router, useFocusEffect } from "expo-router";
import { LockKeyhole } from "lucide-react-native";
import { type Snapshot } from "./live-hold-contract";
import { exclusive, loadArchivedReceipts, loadDraft, requestHold } from "./live-hold-storage";
import { holdClock, holdRemaining, reservationLabel, reservationWindowLabel, reservationListPresentation, serverTime, liveReservationStatus, reservationGroups, reservationGroup } from "./live-checkout-state";
import { lockerDisplayCode } from "./model";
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
export function LiveReservationSummary({ renderReceipt }: {
  renderReceipt: (value: Snapshot, serverNow: number, observedAt: number) => ReactNode;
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
        const { entries: history, incomplete: damaged } = await loadArchivedReceipts();
        const receipts: Receipt[] = [];
        let incomplete = damaged;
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
      } catch {
        if (alive) {
          setState(previous => previous.kind === "loading" ? { kind: "unknown" } : previous);
          setHistoryUnavailable(true);
        }
      }
      finally { running = false; }
    }
    void refresh();
    const listener = AppState.addEventListener("change", next => { if (next === "active") void refresh(); });
    return () => { alive = false; listener.remove(); };
  }, []));
  if (state.kind === "loading") return <Text style={styles.note}>Checking live reservations…</Text>;
  const receipt = state.kind === "receipt" ? state : null;
  const snapshot = receipt?.value ?? null;
  const cards = [...(receipt ? [receipt] : []), ...archived].map((entry) => {
    const at = serverTime(entry.value, entry.observedAt, now.monotonic);
    return { entry, at, group: reservationGroup(entry.value, at) };
  });
  const needsRecovery = state.kind === "unknown" || cards.some(({ entry, group }) =>
    entry === receipt && group === "pending");
  const pending = snapshot?.status === "HOLD";
  const remaining = state.kind === "receipt" && pending ? holdRemaining(state.value, state.observedAt, now.monotonic) : 0;
  const presentation = reservationListPresentation(snapshot, remaining);
  const recoveryCard = <View style={{ gap: 10 }}>
    <Text style={s.heading}>{presentation.heading}</Text>
    <View style={s.card}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
        <View style={styles.icon}><LockKeyhole size={24} color={c.red} /></View>
        <View style={{ flex: 1, gap: 4 }}>
          <Text style={s.strong}>{snapshot?.locker ? lockerDisplayCode(snapshot.locker) : "Locker"}</Text><Text style={styles.note}>{snapshot?.locker?.location ?? "Saved reservation"}</Text>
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
  return <>
    {reservationGroups.map((group) => {
      if (group === "pending") return needsRecovery ? <View key={group}>{recoveryCard}</View> : null;
      const rows = cards.filter((card) => card.group === group).sort((a, b) => {
        if (group === "upcoming") return Date.parse(a.entry.value.startTime) - Date.parse(b.entry.value.startTime);
        const endDifference = Date.parse(a.entry.value.endTime) - Date.parse(b.entry.value.endTime);
        return group === "active" ? endDifference : -endDifference;
      });
      if (!rows.length) return null;
      return <View key={group} style={{ gap: 10 }}>
        {group !== "active" && <Text style={s.heading}>{group === "upcoming" ? "Upcoming" : "Past reservations"}</Text>}
        {rows.map(({ entry, at }) => <View key={entry.value.id}>{renderReceipt(entry.value, at, entry.observedAt)}</View>)}
      </View>;
    })}
    {historyUnavailable && <Text style={styles.note}>Some reservation history could not be verified.</Text>}
    {!cards.length && !needsRecovery && <Text style={styles.note}>No saved live reservation.</Text>}
  </>;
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
