import { rememberPresentation } from "./key-presentation";
import { invalidateLiveAvailability } from "./live-availability";
import { lockerDisplayCode } from "./model";
import { useCallback, useEffect, useRef, useState } from "react";
import { Alert, AppState, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import { ArrowLeft, LockKeyhole } from "lucide-react-native";
import Svg, { Circle } from "react-native-svg";
import { parseSnapshot, type Draft, type Snapshot } from "./live-hold-contract";
import { beginLiveCheckout, discardTerminal, exclusive, loadDraft, loadArchivedDraft, requestHold, requestOwned, localCustomerAccess } from "./live-hold-storage";
import { clearableReceipt, holdClock, holdRemaining, reservationLabel, liveReservationStatus, serverTime } from "./live-checkout-state";
import { useHoldClock } from "./live-reservation-summary";
import { c } from "./ui";
import { payable, paymentIntent, runPayment } from "./live-payment";
import { paymentSheetAvailable, preparePaymentSheet, showPaymentSheet } from "./payment-sheet";

function Action({ title, onPress, disabled = false, primary = false }: {
  title: string; onPress: () => void; disabled?: boolean; primary?: boolean;
}) {
  return <Pressable accessibilityRole="button" accessibilityState={{ disabled }} disabled={disabled} onPress={onPress}
    style={[styles.action, primary && styles.primary, disabled && styles.disabled]}>
    <Text style={[styles.actionText, primary && styles.primaryText]}>{title}</Text>
  </Pressable>;
}
export default function LiveReservationPanel() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [sample, setSample] = useState<{ value: Snapshot; observedAt: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [checked, setChecked] = useState(false);
  const [message, setMessage] = useState("");
  const lock = useRef(false);
  const focused = useRef(false);
  const now = useHoldClock();
  const snapshot = sample?.value ?? null;
  const paymentEnabled = paymentSheetAvailable && !localCustomerAccess();
  const setSnapshot = useCallback((value: Snapshot | null) => {
    setSample(value ? { value, observedAt: performance.now() } : null);
  }, []);
  const refresh = useCallback(async (quiet = false) => {
    if (lock.current) return;
    lock.current = true;
    setChecked(false);
    if (!quiet) { setBusy(true); setSnapshot(null); setMessage(""); }
    try {
      await exclusive(async () => {
        async function recover(saved: Draft) {
          const observedAt = performance.now();
          const value = await requestHold(saved, "recover");
          return { saved, value, observedAt };
        }
        const current = await loadDraft().catch(error => {
          if (!id) throw error;
          return null;
        });
        let receipt = current ? await recover(current) : null;
        if (id && receipt?.value?.id !== id) {
          const archived = await loadArchivedDraft(id);
          receipt = archived ? await recover(archived) : null;
          if (receipt?.value?.id !== id) throw Error("Reservation unavailable");
        }
        setDraft(receipt?.saved ?? null);
        setSample(receipt?.value ? { value: receipt.value, observedAt: receipt.observedAt } : null);
        if (receipt && !receipt.value) setMessage("No matching hold found. Recover again or explicitly retry the same request.");
        setChecked(true);
      });
    } catch { setSnapshot(null); setMessage("Recovery unavailable. No new hold was sent. Retry recovery."); }
    finally { lock.current = false; setBusy(false); }
  }, [id, setSnapshot]);
  useFocusEffect(useCallback(() => {
    focused.current = true;
    void refresh();
    const listener = AppState.addEventListener("change", next => { if (next === "active") void refresh(); });
    return () => { focused.current = false; listener.remove(); };
  }, [refresh]));
  const processing = snapshot?.paymentState === "PROCESSING";
  useEffect(() => {
    if (!processing) return;
    const poll = setInterval(() => {
      if (focused.current && AppState.currentState === "active") void refresh(true);
    }, 5000);
    return () => clearInterval(poll);
  }, [processing, refresh]);
  async function createOrRetry() {
    if (lock.current || !checked) return;
    lock.current = true; setBusy(true); setChecked(false); setSnapshot(null); setMessage("");
    try {
      setSnapshot(await beginLiveCheckout());
      setDraft(await loadDraft());
      setChecked(true);
    } catch { setMessage("Hold not confirmed. Saved request retained if storage succeeded. Recover before retrying."); }
    finally { lock.current = false; setBusy(false); }
  }
  async function cancelOrClear(clear: boolean) {
    if (lock.current || !checked || !draft || !snapshot) return;
    const d = draft, s = snapshot;
    lock.current = true; setBusy(true); setChecked(false); setSnapshot(null); setMessage("");
    try {
      await exclusive(async () => {
        if (clear) { await discardTerminal(d, s); setDraft(null); }
        else {
          const current = await requestHold(d, "recover");
          if (!current || current.id !== s.id || current.status !== "HOLD" || current.paymentState !== "UNPAID" || current.hasPayment || current.reconciliationRequired) throw Error("Hold not cancellable here");
          setSnapshot(await requestHold(d, "cancel", s.id));
        }
        setChecked(true);
      });
    } catch { setMessage("Operation not confirmed. Recover again before taking further action."); }
    finally { lock.current = false; setBusy(false); }
  }
  async function pay() {
    if (lock.current || !checked || !sample || !draft || !paymentEnabled ||
        !payable(sample, performance.now())) return;
    const expected = sample.value;
    lock.current = true; setBusy(true); setChecked(false); setMessage("");
    try {
      await exclusive(async () => {
        const saved = await loadDraft();
        if (!saved || saved.key !== draft.key || saved.token !== draft.token) throw Error("Receipt changed");
        const read = async () => {
          // Include request latency in the deadline estimate to err on the side of expiry.
          const observedAt = performance.now();
          const value = await requestOwned(saved, `/public/reservations/${expected.id}`,
            (body) => parseSnapshot(body, saved));
          if (!value) throw Error("Reservation unavailable");
          return { value, observedAt };
        };
        const result = await runPayment(expected, read, async () => {
          const observedAt = performance.now();
          const intent = await requestOwned(saved, "/public/payments/create-intent",
            (body) => paymentIntent(body, saved, expected), { body: { reservationId: expected.id } });
          if (!intent) throw Error("Payment unavailable");
          return { sample: { value: intent.value, observedAt }, secret: intent.secret };
        }, preparePaymentSheet, () => focused.current && AppState.currentState === "active"
          ? showPaymentSheet() : Promise.resolve("failed"));
        setSample(result.final);
        setChecked(true);
        if (result.final.value.status === "HOLD" && result.final.value.paymentState === "UNPAID")
          setMessage(result.outcome === "cancelled" ? "Payment cancelled." : "Payment has not been confirmed. Check the reservation before trying again.");
      });
    } catch {
      setSnapshot(null);
      setMessage("Payment status could not be verified. Refresh before trying again.");
    } finally { lock.current = false; setBusy(false); invalidateLiveAvailability(); }
  }
  const window = draft?.terms;
  const remaining = sample && snapshot?.status === "HOLD" ? holdRemaining(sample.value, sample.observedAt, now.monotonic) : 0;
  const circumference = 2 * Math.PI * 64;
  const progress = Math.min(1, remaining / 600000);
  const unpaid = !!snapshot && snapshot.paymentState === "UNPAID" && !snapshot.hasPayment && !snapshot.reconciliationRequired;
  const reservationStatus = sample
    ? liveReservationStatus(sample.value, serverTime(sample.value, sample.observedAt, now.monotonic)) : null;
  const digitalKey = checked && !busy && snapshot && ["active", "upcoming"].includes(reservationStatus ?? "");
  const canRetry = !id && checked && !busy && !snapshot && !!window && Date.parse(window.startTime) > now.wall;
  const showPaymentFooter = snapshot?.status === "HOLD" && snapshot.paymentState === "UNPAID" && !snapshot.reconciliationRequired;
  const healthyHold = checked && !busy && !!sample && payable(sample, now.monotonic);
  return <SafeAreaView style={styles.page}>
    <ScrollView style={{ flex: 1 }} contentContainerStyle={styles.content}>
      <Pressable accessibilityRole="button" accessibilityLabel="Back" disabled={busy} onPress={() => router.canGoBack() ? router.back() : router.replace("/reservations")} style={styles.back}>
        <ArrowLeft size={23} color={c.red} /><Text style={styles.actionText}>Back</Text>
      </Pressable>
      <Text accessibilityRole="header" style={styles.title}>{digitalKey ? "Reservation confirmed" : snapshot?.status === "HOLD" ? "Complete reservation" : "Reservation details"}</Text>
      <Text style={styles.caption}>{localCustomerAccess() ? "Local" : "Staging"} reservation · Stripe test mode.</Text>
      {window && <View style={styles.card}>
        <View style={styles.row}><LockKeyhole color={c.red} size={32} /><View style={{ flex: 1 }}><Text style={styles.locker}>{snapshot?.locker ? lockerDisplayCode(snapshot.locker) : "Locker"}</Text><Text style={styles.caption}>{snapshot?.locker?.location ?? "Saved reservation"}</Text></View></View>
        <View style={styles.line} />
        <Text style={styles.subtitle}>{new Date(window.startTime).toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" })}</Text>
        <Text style={styles.caption}>{new Date(window.startTime).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })} – {new Date(window.startTime).toDateString() === new Date(window.endTime).toDateString() ? new Date(window.endTime).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }) : new Date(window.endTime).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}</Text>
      </View>}
      {snapshot && <>
        {snapshot.status === "HOLD" && <View style={styles.timer}>
          <View style={styles.ring}>
            <Svg width={148} height={148} viewBox="0 0 148 148" style={StyleSheet.absoluteFill}>
              <Circle cx={74} cy={74} r={64} fill="none" stroke={c.line} strokeWidth={6} />
              {progress > 0 && <Circle cx={74} cy={74} r={64} fill="none" stroke={c.red} strokeWidth={6} strokeLinecap="round"
                strokeDasharray={[circumference, circumference]} strokeDashoffset={circumference * (1 - progress)} rotation={-90} origin="74, 74" />}
            </Svg>
            <Text style={styles.timerValue}>{holdClock(remaining)}</Text>
            <Text style={styles.caption}>Hold remaining</Text>
          </View>
          <Text style={styles.caption}>{remaining > 0 ? "Your locker is temporarily reserved." : "Hold deadline reached — refresh to verify"}</Text>
        </View>}
        {!showPaymentFooter && <View style={styles.whiteCard}>
          <Text style={styles.subtitle}>Payment summary</Text>
          <Text style={styles.caption}>{reservationLabel(snapshot, remaining)}</Text>
          <View style={styles.line} />
          <View style={styles.row}><Text style={[styles.subtitle, { flex: 1 }]}>{digitalKey ? "Total paid" : "Total"}</Text><Text style={styles.subtitle}>{(snapshot.amount / 100).toFixed(2)} {snapshot.currency.toUpperCase()}</Text></View>
        </View>}
      </>}
      {!!message && <Text accessibilityRole="alert" style={styles.caption}>{message}</Text>}
      {busy && <Text style={styles.caption}>Contacting server…</Text>}
      {checked && !busy && !draft && !snapshot && <Text style={styles.caption}>No saved live reservation.</Text>}
      {!healthyHold && (!digitalKey || !!message) && <Action title="Refresh reservation" disabled={busy} onPress={() => void refresh()} />}
      {canRetry && <Action primary title="Retry same hold" onPress={() => Alert.alert("Create staging hold?", "Reserve real staging inventory temporarily. No charge or unlock.", [{ text: "Cancel", style: "cancel" }, { text: "Confirm hold", onPress: () => void createOrRetry() }])} />}
      {checked && !busy && unpaid && snapshot?.status === "HOLD" && <Pressable accessibilityRole="button" style={styles.cancelLink} onPress={() => Alert.alert("Cancel reservation?", "Release this temporary reservation.", [{ text: "Back", style: "cancel" }, { text: "Cancel reservation", style: "destructive", onPress: () => void cancelOrClear(false) }])}>
        <Text style={styles.actionText}>Cancel reservation</Text>
      </Pressable>}
      {checked && !busy && !id && snapshot && clearableReceipt(snapshot) && <Action title="Clear finished reservation" onPress={() => Alert.alert("Clear receipt?", "Only an expired or cancelled unpaid receipt can be cleared.", [{ text: "Back", style: "cancel" }, { text: "Clear", style: "destructive", onPress: () => void cancelOrClear(true) }])} />}
      {snapshot?.reconciliationRequired && <Text style={styles.caption}>Payment needs review. Contact support before paying again.</Text>}
      {digitalKey && <Action primary title="Manage locker" onPress={() => {
        if (sample) rememberPresentation(sample);
        router.push({ pathname: "/my-locker", params: { id: snapshot.id, live: "1" } });
      }} />}
    </ScrollView>
    {snapshot && showPaymentFooter && <View style={styles.paymentFooter}>
      <View style={styles.row}>
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={styles.subtitle}>Total</Text>
          <Text style={styles.caption}>{reservationLabel(snapshot, remaining)}</Text>
        </View>
        <Text style={styles.subtitle}>{(snapshot.amount / 100).toFixed(2)} {snapshot.currency.toUpperCase()}</Text>
      </View>
      <Action primary disabled={!healthyHold || !paymentEnabled} title={remaining > 0 ? "Continue to payment" : "Hold deadline reached"} onPress={() => void pay()} />
      <Text style={[styles.caption, { textAlign: "center" }]}>{remaining <= 0 ? "Refresh your reservation to check its status." : paymentEnabled ? "Use Stripe test payment details." : "Test payments are unavailable in this build."}</Text>
    </View>}
  </SafeAreaView>;
}
const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: "#F7F5F1" }, content: { paddingHorizontal: 22, paddingTop: 12, gap: 12, paddingBottom: 16 },
  paymentFooter: { backgroundColor: "#F7F5F1", paddingHorizontal: 22, paddingTop: 12, paddingBottom: 10, gap: 8, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.line },
  back: { flexDirection: "row", alignItems: "center", gap: 8, minHeight: 48, alignSelf: "flex-start" },
  title: { fontSize: 30, fontWeight: "700", color: c.ink }, locker: { fontSize: 28, fontWeight: "700", color: c.ink },
  subtitle: { fontSize: 18, fontWeight: "600", color: c.ink }, caption: { fontSize: 14, lineHeight: 20, color: c.sub },
  card: { backgroundColor: c.rose, borderRadius: 22, paddingHorizontal: 16, paddingVertical: 12, gap: 7 }, whiteCard: { backgroundColor: "white", borderRadius: 20, padding: 20, gap: 10, borderColor: c.line, borderWidth: StyleSheet.hairlineWidth },
  row: { flexDirection: "row", alignItems: "center", gap: 12 }, line: { height: StyleSheet.hairlineWidth, backgroundColor: c.line },
  timer: { alignItems: "center", gap: 8, paddingVertical: 4 }, ring: { width: 148, height: 148, alignItems: "center", justifyContent: "center" }, timerValue: { color: c.red, fontSize: 32, fontWeight: "700", fontVariant: ["tabular-nums"] },
  cancelLink: { minHeight: 48, justifyContent: "center", alignItems: "center", paddingHorizontal: 12 },
  action: { minHeight: 50, borderRadius: 28, borderWidth: 1, borderColor: c.red, justifyContent: "center", alignItems: "center", padding: 12 },
  primary: { backgroundColor: c.red }, disabled: { opacity: 0.5 }, actionText: { fontSize: 16, fontWeight: "600", color: c.red, textAlign: "center" }, primaryText: { color: "white" },
});
