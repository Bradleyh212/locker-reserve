import { useState } from "react";
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { ArrowLeft } from "lucide-react-native";
import {
  dateLabel,
  firstStart,
  hour,
  timeLabel,
  validSlot,
  type Slot,
} from "./model";
import { c } from "./ui";

type Props = {
  slot: Slot;
  onCancel: () => void;
  onApply: (slot: Slot) => void;
};

export function TimePicker({ slot, onCancel, onApply }: Props) {
  const [start, setStart] = useState(
    () => validSlot(slot) ? slot.start : firstStart()
  );
  const [hours, setHours] = useState(slot.hours);
  const [error, setError] = useState("");

  const first = firstStart();

  const dates = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(first);
    d.setDate(d.getDate() + i);
    return d;
  });

  const times = Array.from({ length: 24 }, (_, i) => {
    const d = new Date(start);
    d.setHours(i, 0, 0, 0);
    return +d;
  }).filter((t, i, items) =>
    t >= first && items.indexOf(t) === i
  );

  function chooseDate(date: Date) {
    const next = new Date(date);
    next.setHours(new Date(start).getHours(), 0, 0, 0);
    setStart(Math.max(first, +next));
    setError("");
  }

  return (
    <View style={styles.container}>
      <View style={styles.between}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Cancel time selection"
          onPress={onCancel}
          style={styles.back}
        >
          <ArrowLeft size={18} color={c.red} />
          <Text style={styles.heading}>Back</Text>
        </Pressable>
        <Text style={styles.heading}>Choose your time</Text>
      </View>

      <Text style={styles.caption}>
        {new Date(start).toLocaleDateString(undefined, {
          month: "long",
          year: "numeric",
        })}
      </Text>

      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.horizontal}
      >
        {dates.map((d) => {
          const active =
            d.toDateString() === new Date(start).toDateString();

          return (
            <Pressable
              key={d.toDateString()}
              accessibilityRole="button"
              accessibilityLabel={dateLabel(+d)}
              accessibilityState={{ selected: active }}
              onPress={() => chooseDate(d)}
              style={[styles.day, active && styles.active]}
            >
              <Text style={[styles.caption, active && styles.white]}>
                {d.toLocaleDateString(undefined, { weekday: "short" })}
              </Text>
              <Text style={[styles.dayNumber, active && styles.white]}>
                {d.getDate()}
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>

      <View style={styles.between}>
        <Text style={styles.heading}>Start time</Text>
        <Text style={styles.caption}>{timeLabel(start)}</Text>
      </View>

      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.horizontal}
      >
        {times.map((t) => (
          <Pressable
            key={t}
            accessibilityRole="button"
            accessibilityState={{ selected: t === start }}
            onPress={() => {
              setStart(t);
              setError("");
            }}
            style={[styles.chip, t === start && styles.active]}
          >
            <Text style={[
              styles.chipText,
              t === start && styles.white
            ]}>
              {timeLabel(t)}
            </Text>
          </Pressable>
        ))}
      </ScrollView>

      <Text style={styles.heading}>Duration</Text>

      <View style={styles.horizontal}>
        {[1, 2, 4].map((n) => (
          <Pressable
            key={n}
            accessibilityRole="button"
            accessibilityState={{ selected: hours === n }}
            onPress={() => {
              setHours(n);
              setError("");
            }}
            style={[
              styles.chip,
              { flex: 1 },
              hours === n && styles.active
            ]}
          >
            <Text style={[
              styles.chipText,
              hours === n && styles.white
            ]}>
              {n} {n === 1 ? "hour" : "hours"}
            </Text>
          </Pressable>
        ))}
      </View>

      <View style={styles.summary}>
        <Text style={styles.caption}>Reservation window</Text>
        <Text style={styles.heading}>{dateLabel(start)}</Text>
        <Text style={styles.chipText}>
          {timeLabel(start)} – {timeLabel(start + hours * hour)}
          {new Date(start).toDateString() !==
            new Date(start + hours * hour).toDateString()
              ? " (next day)" : ""}
        </Text>
      </View>

      {!!error && (
        <Text accessibilityRole="alert" style={styles.caption}>
          {error}
        </Text>
      )}

      <Pressable
        accessibilityRole="button"
        style={styles.apply}
        onPress={() => {
          if (!validSlot({ start, hours })) {
            setError("Choose a future reservation time.");
            return;
          }
          onApply({ start, hours });
        }}
      >
        <Text style={styles.applyText}>Show availability</Text>
      </Pressable>

      <Text style={styles.timezone}>
        Times are shown in your local time zone.
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { gap: 12 },
  between: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  back: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  horizontal: {
    flexDirection: "row",
    gap: 6,
  },
  heading: {
    fontSize: 14,
    fontWeight: "600",
    color: c.ink,
  },
  caption: { fontSize: 12, color: c.sub },
  day: {
    minWidth: 47,
    paddingVertical: 10,
    paddingHorizontal: 8,
    borderRadius: 14,
    backgroundColor: "#F3EFEB",
    alignItems: "center",
    gap: 4,
  },
  dayNumber: {
    fontSize: 19,
    fontWeight: "600",
    color: c.ink,
  },
  chip: {
    minHeight: 40,
    paddingHorizontal: 14,
    borderRadius: 14,
    backgroundColor: "#F3EFEB",
    alignItems: "center",
    justifyContent: "center",
  },
  chipText: { fontSize: 13, color: c.ink },
  active: { backgroundColor: c.red },
  white: { color: "#FFFFFF" },
  summary: {
    backgroundColor: c.rose,
    padding: 12,
    borderRadius: 14,
    gap: 4,
  },
  apply: {
    minHeight: 46,
    borderRadius: 24,
    backgroundColor: c.red,
    alignItems: "center",
    justifyContent: "center",
  },
  applyText: {
    color: "white",
    fontSize: 15,
    fontWeight: "600",
  },
  timezone: {
    fontSize: 11,
    color: c.sub,
    textAlign: "center",
  },
});
