import { HoldRejected } from "./live-hold-contract";
import { beginLiveCheckout, liveCheckoutTerms } from "./live-hold-storage";
import { useEffect, useRef, useState } from "react";
import { router } from "expo-router";
import {
  ActivityIndicator,
  LayoutAnimation,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import {
  ArrowRight,
  ArrowLeft,
  Bookmark,
  CalendarClock,
  CheckCircle2,
  LockKeyhole,
} from "lucide-react-native";
import {
  available,
  catalog,
  customerDiscoverable,
  dateLabel,
  demoRate,
  hour,
  readAvailability,
  testLockerId,
  testLockerLocation,
  lockerDisplayCode,
  timeLabel,
  validSlot,
  type Locker,
} from "./model";
import { useSession } from "./session";
import { c } from "./ui";
import { useSaved } from "./saved";
import { TimePicker } from "./time-picker";
import { useSlotValidity } from "./slot-validity";

export function LockerPicker({
  location,
  initialLockerId,
  maxHeight,
onHeightChange,
}: {
  location: string;
  initialLockerId?: string;
  maxHeight: number;
  onHeightChange?: (height: number) => void;
}) {
  const {
    mode, slot, bookings, select, ready, confirm, changeSlot,
    error: storageError, retry,
  } = useSession();

  const saved = useSaved();
  const [editingTime, setEditingTime] = useState(false);
  const [dismissedStart, setDismissedStart] =
    useState<number | null>(null);
  const [review, setReview] = useState(false);
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);
  const [checkoutError, setCheckoutError] = useState("");

  function changeStep(next: boolean) {
    if (Platform.OS !== "web") {
      LayoutAnimation.configureNext(
        LayoutAnimation.Presets.easeInEaseOut
      );
    }
    setCheckoutError("");
    setReview(next);
  }

  const [chosen, setChosen] = useState<string | null>(initialLockerId ?? null);
  const [attempt, refresh] = useState(0);
  const [result, setResult] = useState<{
    key: string;
    rows: Locker[];
    error?: string;
  }>();

  const demo = mode === "demo";
  const valid = useSlotValidity(slot);
  const showTimePicker =
    editingTime || (!valid && dismissedStart !== slot.start);
  const key = [mode, slot.start, slot.hours, slot.immediate, attempt].join("-");

  useEffect(() => {
    if (mode !== "live" || !validSlot(slot)) return;

    const ctrl = new AbortController();
    let active = true;
    const timer = setTimeout(() => ctrl.abort(), 10000);

    readAvailability(
      process.env.EXPO_PUBLIC_API_BASE_URL ?? "",
      slot,
      ctrl.signal,
    )
      .then((rows) => {
        if (active) setResult({ key, rows });
      })
      .catch((e: Error) => {
        if (active) setResult({
          key,
          rows: [],
          error: ctrl.signal.aborted
            ? "Request timed out. Check your connection."
            : e.message,
        });
      })
      .finally(() => clearTimeout(timer));

    return () => {
      active = false;
      clearTimeout(timer);
      ctrl.abort();
    };
  }, [mode, slot, key]);

  const rows = (demo
    ? available(slot, bookings)
    : result?.key === key ? result.rows : []
  ).filter((l) =>
    !demo && location === testLockerLocation
      ? !!testLockerId && l.id === testLockerId
      : l.location === location && (demo || customerDiscoverable(l))
  );

  const lockers = demo
    ? catalog.filter((l) => l.location === location)
    : rows;

  const loading = demo ? !ready : result?.key !== key;
  const error = demo ? storageError
    : result?.key === key ? result.error : undefined;

  const selected = valid && !loading && !error
    ? rows.find((l) => l.id === chosen)
    : undefined;

  async function liveCheckout() {
    const terms = liveCheckoutTerms(selected?.id, slot);
    if (demo || !terms || saving.current) return;
    saving.current = true;
    setBusy(true);
    setCheckoutError("");
    try {
      await beginLiveCheckout(terms);
      router.push("/live-reservation");
    } catch (error) {
      if (!(error instanceof HoldRejected)) router.push("/live-reservation");
      else {
        changeStep(false);
        setCheckoutError(error.message);
        refresh((n) => n + 1);
      }
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }

  async function checkout() {
    if (!demo || !selected || !validSlot(slot) || saving.current) return;

    saving.current = true;
    setBusy(true);
    setCheckoutError("");

    try {
      const id = await confirm();
      router.replace({ pathname: "/confirmation", params: { id } });
    } catch (e) {
      setCheckoutError(
        e instanceof Error ? e.message : "Could not save the preview."
      );
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }

  if (showTimePicker) {
    return (
      <ScrollView
        key="time-picker"
        style={{ height: maxHeight }}
        onContentSizeChange={(_, h) => onHeightChange?.(h)}
        showsVerticalScrollIndicator={false}
      >
        <TimePicker
          slot={slot}
          onCancel={() => {
              if (!valid) setDismissedStart(slot.start);
              setEditingTime(false);
            }}
          onApply={(next) => {
            if (
              next.start !== slot.start ||
              next.hours !== slot.hours ||
              !!next.immediate !== !!slot.immediate
            ) {
              changeSlot(next);
            }
            setEditingTime(false);
          }}
        />
      </ScrollView>
    );
  }

  const canReview = selected && (demo || liveCheckoutTerms(selected.id, slot));

  if (review && canReview) {
    return (
      <ScrollView
        style={{ height: maxHeight }}
        onContentSizeChange={(_, h) => onHeightChange?.(h)}
        contentContainerStyle={{ gap: 14 }}
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.between}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Back to locker selection"
            disabled={busy}
            onPress={() => changeStep(false)}
            style={{ flexDirection: "row", alignItems: "center", gap: 8 }}
          >
            <ArrowLeft size={18} color={c.red} />
            <Text style={styles.heading}>Back</Text>
          </Pressable>
          <Text style={styles.caption}>STEP 2 OF 2</Text>
        </View>

        <Text style={styles.checkoutTitle}>
          {demo ? "Review reservation" : "Locker details"}
        </Text>

        <View style={styles.summaryCard}>
          <View style={styles.between}>
            <View style={{ flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: 10 }}>
              <LockKeyhole size={24} color={c.red} />
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={styles.checkoutTitle}>{lockerDisplayCode(selected)}</Text>
                <Text style={styles.caption}>{selected.location}</Text>
              </View>
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={
                saved.has(selected, mode)
                  ? "Remove from saved lockers"
                  : "Save locker"
              }
              disabled={!saved.ready || saved.busy || busy}
              onPress={() => void saved.toggle(selected, mode)}
            >
              <Bookmark
                size={23}
                color={c.red}
                fill={saved.has(selected, mode) ? c.red : "none"}
              />
            </Pressable>
          </View>

          <View style={styles.divider} />
          <Text style={styles.heading}>
            {slot.immediate ? "Starts upon confirmation" : dateLabel(slot.start)}
          </Text>
          <Text style={styles.caption}>
            {slot.immediate
              ? "Immediate access"
              : timeLabel(slot.start) + " – " +
                timeLabel(slot.start + slot.hours * hour)}
            {" · "}{slot.hours} h
          </Text>
        </View>

        {demo ? (
          <>
            <View style={styles.between}>
              <View>
                <Text style={styles.heading}>Total</Text>
                <Text style={styles.caption}>
                  {slot.hours} h × ${demoRate.toFixed(2)} / hour
                </Text>
              </View>
              <Text style={styles.checkoutTitle}>
                ${(slot.hours * demoRate).toFixed(2)} CAD
              </Text>
            </View>

            <Pressable
              accessibilityRole="button"
              disabled={busy}
              onPress={() => void checkout()}
              style={[styles.payButton, busy && { opacity: 0.5 }]}
            >
              <Text style={styles.payText}>
                {busy ? "Saving…" : "Confirm demo reservation"}
              </Text>
            </Pressable>

            <Text style={styles.caption}>
              Demo only. No payment or locker hold is created.
            </Text>
          </>
        ) : (
          <>
            <Text style={styles.caption}>
              Continue to reserve this locker temporarily. No payment or unlock yet.
            </Text>
            {liveCheckoutTerms(selected.id, slot) && (
              <Pressable
                accessibilityRole="button"
                disabled={busy}
                onPress={() => void liveCheckout()}
                style={styles.payButton}
              >
                <Text style={styles.payText}>{busy ? "Reserving…" : "Continue to checkout"}</Text>
              </Pressable>
            )}
          </>
        )}

        {!!checkoutError && (
          <Text accessibilityRole="alert" style={styles.caption}>
            {checkoutError}
          </Text>
        )}
        {!!saved.error && (
          <Text style={styles.caption}>{saved.error}</Text>
        )}
      </ScrollView>
    );
  }

  return (
    <ScrollView
      style={{ height: maxHeight }}
        onContentSizeChange={(_, h) => onHeightChange?.(h)}
      contentContainerStyle={{ gap: 12 }}
      showsVerticalScrollIndicator={false}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Change date and time"
        onPress={() => setEditingTime(true)}
        style={styles.date}
      >
        <CalendarClock size={18} color={c.red} />
        <Text style={styles.caption}>
          {slot.immediate
            ? "Reserve now"
            : dateLabel(slot.start) + " · " + timeLabel(slot.start)}
          {" · "}{slot.hours} h
        </Text>
      </Pressable>

      {!!checkoutError && <Text accessibilityRole="alert" style={styles.caption}>{checkoutError}</Text>}
      {!valid ? (
        <Text style={styles.caption}>Choose a future reservation time.</Text>
      ) : error ? (
        <View style={{ gap: 8 }}>
          <Text style={styles.caption}>{error}</Text>
          <Pressable onPress={() => demo
            ? retry() : refresh((n) => n + 1)}>
            <Text style={{ color: c.red }}>Retry</Text>
          </Pressable>
        </View>
      ) : loading ? (
        <ActivityIndicator color={c.red} />
      ) : (
        <>
          <Text style={styles.heading}>Choose a locker</Text>

          <View style={styles.legend}>
            <Text style={{ color: "#16865D", fontSize: 12 }}>
              ● Available
            </Text>
            {demo && (
              <Text style={styles.caption}>● Taken</Text>
            )}
          </View>

          <View style={styles.grid}>
            {lockers.map((locker) => {
              const free = rows.some((l) => l.id === locker.id);
              const active = selected?.id === locker.id;
              const color = active ? c.red
                : free ? "#16865D" : "#B5B5B5";

              return (
                <Pressable
                  key={locker.id}
                  accessibilityRole="button"
                  accessibilityLabel={lockerDisplayCode(locker) + " at " + locker.location}
                  accessibilityState={{ selected: active, disabled: !free }}
                  disabled={!free}
                  onPress={() => setChosen(locker.id)}
                  style={[
                    styles.cell,
                    { borderColor: color },
                    active && { backgroundColor: c.rose },
                  ]}
                >
                  {active
                    ? <CheckCircle2 size={20} color={color} />
                    : <LockKeyhole size={20} color={color} />}
                  <Text style={{ fontSize: 12, color }}>
                    {lockerDisplayCode(locker)}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          {!rows.length && (
            <Text style={styles.caption}>
              No lockers available for this location and time.
            </Text>
          )}

          <View style={styles.divider} />

          <View style={styles.between}>
            <Text style={styles.caption}>Selected locker</Text>
            <Text style={styles.heading}>{selected ? lockerDisplayCode(selected) : "—"}</Text>
          </View>

          {demo && (
            <View style={styles.between}>
              <Text style={styles.caption}>Demo price</Text>
              <Text style={styles.heading}>
                ${demoRate.toFixed(2)} CAD / hour
              </Text>
            </View>
          )}

          {!demo && selected && !canReview && (
            <Text style={styles.caption}>Checkout is unavailable for this locker.</Text>
          )}
          <Pressable
            accessibilityRole="button"
            disabled={!canReview}
            onPress={() => {
              if (!canReview || !selected || !validSlot(slot)) return;
              select(selected);
              changeStep(true);
            }}
            style={[
              styles.continueButton,
              !canReview && { opacity: 0.4 },
            ]}
          >
            <Text style={styles.continueText}>Continue</Text>
            <ArrowRight size={18} color={c.red} />
          </Pressable>
        </>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  checkoutTitle: {
    fontSize: 21, fontWeight: "700", color: c.ink,
  },
  summaryCard: {
    borderRadius: 16,
    backgroundColor: c.rose,
    padding: 14,
    gap: 10,
  },
  payButton: {
    minHeight: 48,
    borderRadius: 24,
    backgroundColor: c.red,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 12,
  },
  payText: {
    color: "white", fontSize: 15, fontWeight: "600",
  },
  heading: { fontSize: 14, fontWeight: "600", color: c.ink },
  caption: { fontSize: 12, color: c.sub },
  date: {
    flexDirection: "row", alignItems: "center", gap: 8,
    borderRadius: 16, padding: 10, backgroundColor: c.rose,
  },
  legend: { flexDirection: "row", gap: 16 },
  grid: {
    flexDirection: "row", flexWrap: "wrap", gap: 6,
  },
  cell: {
    width: "23%", minHeight: 60, borderWidth: 1,
    borderRadius: 12, alignItems: "center",
    justifyContent: "center", gap: 5,
  },
  divider: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: "#DCD5CF",
  },
  between: {
    flexDirection: "row", justifyContent: "space-between",
    alignItems: "center",
  },
  continueButton: {
    minHeight: 46, borderRadius: 24, borderWidth: 1,
    borderColor: c.red, flexDirection: "row",
    alignItems: "center", justifyContent: "center", gap: 8,
  },
  continueText: { color: c.red, fontWeight: "600" },
});
