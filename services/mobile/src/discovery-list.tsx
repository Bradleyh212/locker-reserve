import { LockerLogo } from "./locker-logo";
import { useEffect, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from "react-native";
import {
  ArrowLeft,
  CalendarClock,
  ChevronRight,
  Search,
} from "lucide-react-native";
import {
  available,
  customerDiscoverable,
  dateLabel,
  readAvailability,
  timeLabel,
  validSlot,
  type Locker,
} from "./model";
import { useSession } from "./session";
import { LockerPicker } from "./locker-picker";
import { TimePicker } from "./time-picker";
import { useSlotValidity } from "./slot-validity";
import { Button, Copy, c, s } from "./ui";

export function DiscoveryList({
  initialLocker,
}: {
  initialLocker?: Locker;
}) {
  const {
    mode, slot, bookings, ready, error: storageError,
    retry, changeSlot,
  } = useSession();

  const [query, setQuery] = useState("");
  const [chosen, setChosen] = useState<Locker | null>(initialLocker ?? null);
  const [editingTime, setEditingTime] = useState(false);
  const [dismissedStart, setDismissedStart] =
    useState<number | null>(null);
  const [height, setHeight] = useState(0);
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

  const rows = demo
    ? available(slot, bookings)
    : result?.key === key ? result.rows : [];

  const error = demo
    ? storageError
    : result?.key === key ? result.error : undefined;

  const loading = demo ? !ready : result?.key !== key;

  const filtered = rows.filter((l) =>
    (demo || customerDiscoverable(l)) && (l.location + " " + l.code)
      .toLowerCase()
      .includes(query.trim().toLowerCase())
  );

  return (
    <View
      style={{ flex: 1 }}
      onLayout={(e) => setHeight(e.nativeEvent.layout.height)}
    >
      {chosen ? (
        <View style={{ flex: 1, gap: 12 }}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Back to locker list"
            onPress={() => {
              setChosen(null);
              refresh((n) => n + 1);
            }}
            style={[s.row, { minHeight: 44 }]}
          >
            <ArrowLeft size={20} color={c.red} />
            <Text style={s.strong}>Back to list</Text>
          </Pressable>

          <View style={[s.card, { flex: 1, padding: 12 }]}>
            <Text style={s.heading}>{chosen.location}</Text>
            <LockerPicker
              key={mode + ":" + chosen.id}
              location={chosen.location}
              initialLockerId={chosen.id}
              maxHeight={Math.max(0, height - 118)}
            />
          </View>
        </View>
      ) : (
        <ScrollView
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
          contentContainerStyle={{ gap: 14, paddingBottom: 12 }}
        >


          {showTimePicker ? (
            <View style={s.card}>
              <TimePicker
                slot={slot}
                onCancel={() => {
              if (!valid) setDismissedStart(slot.start);
              setEditingTime(false);
            }}
                onApply={(next) => {
                  changeSlot(next);
                  setEditingTime(false);
                }}
              />
            </View>
          ) : (
            <>
              <View style={[s.card, s.row, { paddingVertical: 4 }]}>
                <Search size={20} color={c.sub} />
                <TextInput
                  accessibilityLabel="Search lockers"
                  placeholder="Location or locker ID"
                  placeholderTextColor={c.sub}
                  value={query}
                  onChangeText={setQuery}
                  style={{
                    flex: 1,
                    minHeight: 44,
                    fontSize: 15,
                    color: c.ink,
                  }}
                />
              </View>

              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Change date and time"
                onPress={() => setEditingTime(true)}
                style={[s.card, s.row, {
                  backgroundColor: c.rose,
                  padding: 12,
                }]}
              >
                <CalendarClock size={20} color={c.red} />
                <Text style={{ flex: 1, color: c.ink }}>
                  {slot.immediate
                    ? "Reserve now"
                    : dateLabel(slot.start) + " · " + timeLabel(slot.start)}
                  {" · "}{slot.hours} h
                </Text>
                <ChevronRight size={18} color={c.red} />
              </Pressable>

              {!valid ? (
                <Copy>Choose a future reservation time.</Copy>
              ) : error ? (
                <View style={s.card}>
                  <Copy>{error}</Copy>
                  <Button
                    label="Retry"
                    secondary
                    onPress={() =>
                      demo ? retry() : refresh((n) => n + 1)
                    }
                  />
                </View>
              ) : loading ? (
                <ActivityIndicator
                  accessibilityLabel="Loading lockers"
                  color={c.red}
                />
              ) : (
                <>
                  <Text style={s.label}>
                    {filtered.length} AVAILABLE
                  </Text>

                  {filtered.map((locker) => (
                    <Pressable
                      key={locker.id}
                      accessibilityRole="button"
                      accessibilityLabel={
                        locker.code + " at " + locker.location
                      }
                      onPress={() => setChosen(locker)}
                      style={[s.card, s.row, {
                        padding: 12,
                      }]}
                    >
                      <LockerLogo />

                      <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
                        <Text numberOfLines={1} style={s.strong}>{locker.code}</Text>
                        <Text numberOfLines={2} style={{ color: c.sub }}>
                          {locker.location}
                        </Text>
                        <Text style={{
                          color: c.green,
                          fontSize: 12,
                        }}>
                          ● Available
                        </Text>
                      </View>

                      <ChevronRight size={20} color={c.red} />
                    </Pressable>
                  ))}

                  {!filtered.length && (
                    <Copy>No matching lockers</Copy>
                  )}
                </>
              )}
            </>
          )}
        </ScrollView>
      )}
    </View>
  );
}
