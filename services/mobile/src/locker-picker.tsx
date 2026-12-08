import { useEffect, useState } from "react";
import { router } from "expo-router";
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import {
  ArrowRight,
  CalendarClock,
  CheckCircle2,
  LockKeyhole,
} from "lucide-react-native";
import {
  available,
  catalog,
  dateLabel,
  demoRate,
  readAvailability,
  timeLabel,
  validSlot,
  type Locker,
} from "./model";
import { useSession } from "./session";
import { c } from "./ui";

export function LockerPicker({
  location,
  maxHeight,
}: {
  location: string;
  maxHeight: number;
}) {
  const {
    mode, slot, bookings, select, ready,
    error: storageError, retry,
  } = useSession();

  const [chosen, setChosen] = useState<string | null>(null);
  const [attempt, refresh] = useState(0);
  const [result, setResult] = useState<{
    key: string;
    rows: Locker[];
    error?: string;
  }>();

  const demo = mode === "demo";
  const valid = validSlot(slot);
  const key = [mode, slot.start, slot.hours, attempt].join("-");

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
  ).filter((l) => l.location === location);

  const lockers = demo
    ? catalog.filter((l) => l.location === location)
    : rows;

  const loading = demo ? !ready : result?.key !== key;
  const error = demo ? storageError
    : result?.key === key ? result.error : undefined;

  const selected = valid && !loading && !error
    ? rows.find((l) => l.id === chosen)
    : undefined;

  return (
    <ScrollView
      style={{ maxHeight }}
      contentContainerStyle={{ gap: 12 }}
      showsVerticalScrollIndicator={false}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Change date and time"
        onPress={() => router.push("/time")}
        style={styles.date}
      >
        <CalendarClock size={18} color={c.red} />
        <Text style={styles.caption}>
          {dateLabel(slot.start)} · {timeLabel(slot.start)}
          {" · "}{slot.hours} h
        </Text>
      </Pressable>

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
                  accessibilityLabel={locker.code + " at " + locker.location}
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
                    {locker.code}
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
            <Text style={styles.heading}>{selected?.code ?? "—"}</Text>
          </View>

          {demo && (
            <View style={styles.between}>
              <Text style={styles.caption}>Demo price</Text>
              <Text style={styles.heading}>
                ${demoRate.toFixed(2)} CAD / hour
              </Text>
            </View>
          )}

          <Pressable
            accessibilityRole="button"
            disabled={!selected}
            onPress={() => {
              if (!selected || !validSlot(slot)) return;
              select(selected);
              router.push("/locker");
            }}
            style={[
              styles.continueButton,
              !selected && { opacity: 0.4 },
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
