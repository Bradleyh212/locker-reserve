import { router, useLocalSearchParams } from "expo-router";
import {
  ActivityIndicator,
  Pressable,
  Text,
  TextInput,
  View,
} from "react-native";
import {
  CalendarClock,
  ChevronRight,
  LockKeyhole,
  Search,
} from "lucide-react-native";
import {
  available,
  dateLabel,
  availabilityState, availabilityLabel, lockerDisplayCode,
  timeLabel,
  validSlot,
} from "../src/model";
import { visibleInDiscovery } from "../src/live-availability";
import { useSession } from "../src/session";

import { Button, c, Copy, Page, s } from "../src/ui";
export default function Availability() {
  const {
    mode,
    slot,
    bookings,
    select,
    ready,
    error: storageError,
    retry, liveAvailability,
  } = useSession();
  const params = useLocalSearchParams<{ view?: string; q?: string }>();
  const query = params.q ?? "";
  const demo = mode === "demo";
  const { known, owned, refresh } = liveAvailability;
  const rows = demo ? available(slot, bookings) : liveAvailability.rows;
  const error = demo ? storageError : liveAvailability.error;
  const loading = demo ? !ready : liveAvailability.loading;
  const stateFor = (id: string) => demo ? "available" : availabilityState(id, rows, known, owned);
  const filtered = rows.filter((l) =>
    (demo || visibleInDiscovery(l) || l.id === owned?.lockerId) && (l.location + " " + lockerDisplayCode(l))
      .toLowerCase()
      .includes(query.trim().toLowerCase()),
  );
  return (
    <Page>
      <Copy>
        {demo
          ? "Sample lockers on the Ottawa campus."
          : "Available lockers from the customer API."}
      </Copy>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Change date and time"
        onPress={() => router.push("/time")}
        style={[s.card, s.between]}
      >
        <CalendarClock color={c.red} />
        <View style={{ flex: 1 }}>
          <Text style={s.strong}>{dateLabel(slot.start)}</Text>
          <Copy>
            {timeLabel(slot.start)} · {slot.hours}{" "}
            {slot.hours === 1 ? "hour" : "hours"}
          </Copy>
        </View>
        <ChevronRight color={c.sub} />
      </Pressable>
      <View style={[s.card, s.row, { paddingVertical: 4 }]}>
        <Search size={20} color={c.sub} />
        <TextInput
          accessibilityLabel="Search lockers"
          placeholder="Building or locker ID"
          placeholderTextColor={c.sub}
          value={query}
          onChangeText={(q) => router.setParams({ q })}
          style={{ flex: 1, minHeight: 46, fontSize: 16, color: c.ink }}
        />
      </View>
      {error ? (
        <View style={s.card}>
          <Text style={s.strong}>Couldn’t load availability</Text>
          <Copy>{error}</Copy>
          <Button
            secondary
            label="Retry"
            onPress={() => (demo ? retry() : refresh())}
          />
        </View>
      ) : loading ? (
        <ActivityIndicator accessibilityLabel="Loading lockers" color={c.red} />
      ) : !validSlot(slot) ? (
        <Button
          label="Choose a future time"
          onPress={() => router.push("/time")}
        />
      ) : (
        <>
          <Text style={s.label}>{!demo && !liveAvailability.complete && !rows.length
            ? "Availability unknown" : `${filtered.filter((l) => stateFor(l.id) === "available").length} AVAILABLE`}</Text>
          {filtered.map((l) => (
            <Pressable
              key={l.id}
              accessibilityRole="button"
              disabled={stateFor(l.id) === "unavailable"}
              accessibilityLabel={lockerDisplayCode(l) + " at " + l.location}
              onPress={() => {
                if (stateFor(l.id) === "owned" && owned) {
                  router.push({ pathname: "/live-reservation", params: { id: owned.id } });
                  return;
                }
                select(l);
                router.push("/locker");
              }}
              style={[s.card, s.row]}
            >
              <View
                style={{
                  backgroundColor: c.rose,
                  padding: 13,
                  borderRadius: 13,
                }}
              >
                <LockKeyhole color={c.red} />
              </View>
              <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
                <Text numberOfLines={1} style={s.strong}>{lockerDisplayCode(l)}</Text>
                <Copy>{l.location}</Copy>
                {!demo && <Copy>{stateFor(l.id) === "owned" ? "Resume checkout" : availabilityLabel[stateFor(l.id)]}</Copy>}
              </View>
              <ChevronRight size={20} color={c.sub} />
            </Pressable>
          ))}
          {!filtered.length && (
            <View style={s.card}>
              <Text style={s.strong}>No matching lockers</Text>
              <Copy>Try another building or choose a different time.</Copy>
            </View>
          )}
        </>
      )}
    </Page>
  );
}
