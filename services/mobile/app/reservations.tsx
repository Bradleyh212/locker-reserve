import { rememberPresentation } from "../src/key-presentation";
import { lockerDisplayCode } from "../src/model";
import { receiptBooking, liveReservationStatus, reservationLabel } from "../src/live-checkout-state";
import { liveCheckoutConfigured } from "../src/live-hold-storage";
import { LiveReservationSummary } from "../src/live-reservation-summary";
import { useEffect, useState } from "react";
import { router } from "expo-router";
import {
  AppState,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";
import {
  ArrowRight,
  CalendarClock,
  ChevronRight,
  Clock,
  LockKeyhole,
} from "lucide-react-native";
import Svg, { Circle } from "react-native-svg";
import {
  dateLabel,
  timeLabel,
  hour,
  reservationStatus,
  type Booking,
} from "../src/model";
import { useSession } from "../src/session";
import { Button, Copy, Heading, Page, c, s } from "../src/ui";

function openReservation(booking: Booking) {
  router.push({
    pathname: "/my-locker",
    params: { id: booking.id },
  });
}

function reservationWindow(booking: Booking, now: number) {
  const end = booking.start + booking.hours * hour;

  const today = new Date(now).toDateString();
  const date = new Date(booking.start).toDateString();

  const day = date === today
    ? "Today"
    : dateLabel(booking.start);

  const endDay = date !== new Date(end).toDateString()
    ? dateLabel(end) + " "
    : "";

  return day + " · " + timeLabel(booking.start) +
    " – " + endDay + timeLabel(end);
}

function ActiveCard({
  booking,
  now,
  demo,
  onOpen,
}: {
  booking: Booking;
  now: number;
  demo: boolean;
  onOpen?: () => void;
}) {
  const duration = booking.hours * hour;
  const remaining = Math.max(0, booking.start + duration - now);
  const minutes = Math.ceil(remaining / 60000);
  const progress = Math.min(1, remaining / duration);
  const circumference = 2 * Math.PI * 34;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={"View active reservation " + lockerDisplayCode(booking.locker)}
      onPress={onOpen ?? (() => openReservation(booking))}
      style={({ pressed }) => [
        styles.activeCard,
        { opacity: pressed ? 0.9 : 1 },
      ]}
    >
      <View style={s.row}>
        <View style={styles.activeDot} />
        <Text style={styles.activeCaption}>Active reservation</Text>
      </View>

      <View style={s.between}>
        <View style={{ flex: 1, gap: 6 }}>
          <Text style={styles.lockerCode}>
            {lockerDisplayCode(booking.locker)}
          </Text>
          <Text style={styles.activeCaption}>
            {booking.locker.location}
          </Text>
        </View>

        <View style={styles.ring}>
          <Svg
            width={92}
            height={92}
            viewBox="0 0 80 80"
            style={StyleSheet.absoluteFill}
          >
            <Circle
              cx={40}
              cy={40}
              r={34}
              stroke="rgba(255,255,255,0.22)"
              strokeWidth={4}
              fill="none"
            />
            <Circle
              cx={40}
              cy={40}
              r={34}
              stroke="white"
              strokeWidth={4}
              strokeLinecap="round"
              strokeDasharray={[circumference, circumference]}
              strokeDashoffset={circumference * (1 - progress)}
              rotation={-90}
              origin="40, 40"
              fill="none"
            />
          </Svg>

          <Text style={styles.ringValue}>
            {minutes >= 60
              ? Math.floor(minutes / 60) + "h " +
                String(minutes % 60).padStart(2, "0") + "m"
              : minutes}
          </Text>

          <Text style={styles.ringCaption}>
            {minutes >= 60 ? "remaining" : "min left"}
          </Text>
        </View>
      </View>

      <View style={styles.activeDivider} />

      <View style={s.row}>
        <Clock size={17} color="#F1D9DF" />
        <Text style={[styles.activeCaption, { flex: 1 }]}>
          {reservationWindow(booking, now)}
        </Text>
      </View>

      <View style={styles.accessButton}>
        <LockKeyhole size={19} color={c.red} />

        <Text style={styles.accessText}>
          {demo ? "Access my locker" : "View reservation"}
        </Text>

        <ArrowRight size={19} color={c.red} />
      </View>
    </Pressable>
  );
}

function ReservationRow({
  booking,
  now,
  past = false,
  label,
  onOpen,
}: {
  booking: Booking;
  now: number;
  past?: boolean;
  label?: string;
  onOpen?: () => void;
}) {
  const Icon = past ? LockKeyhole : CalendarClock;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={"View reservation " + lockerDisplayCode(booking.locker) +
        ", " + reservationWindow(booking, now)}
      onPress={onOpen ?? (() => openReservation(booking))}
      style={({ pressed }) => [
        styles.reservationRow,
        { opacity: pressed ? 0.65 : 1 },
      ]}
    >
      <View style={[
        styles.iconBox,
        past && { backgroundColor: "#F0EDE8" },
      ]}>
        <Icon size={21} color={past ? c.sub : c.red} />
      </View>

      <View style={{ flex: 1, gap: 4 }}>
        <Text style={s.strong}>{lockerDisplayCode(booking.locker)}</Text>
        <Text style={styles.location}>
          {booking.locker.location}
        </Text>
        <Text style={styles.window}>
          {reservationWindow(booking, now)}
          {label ? " · " + label : ""}
        </Text>
      </View>

      <ChevronRight
        size={19}
        color={past ? c.sub : c.red}
      />
    </Pressable>
  );
}

export default function Reservations() {
  const { bookings, error, retry, ready, mode } = useSession();
  const [now, setNow] = useState(Date.now);

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);

    const listener = AppState.addEventListener("change", (state) => {
      if (state === "active") setNow(Date.now());
    });

    return () => {
      clearInterval(timer);
      listener.remove();
    };
  }, []);

  const active = bookings
    .filter((b) => reservationStatus(b, now) === "active")
    .sort((a, b) => a.start + a.hours * hour - b.start - b.hours * hour);

  const upcoming = bookings
    .filter((b) => reservationStatus(b, now) === "upcoming")
    .sort((a, b) => a.start - b.start);

  const past = bookings
    .filter((b) => reservationStatus(b, now) === "expired")
    .sort((a, b) => b.start - a.start);

  return (
    <Page showModeLabel={false}>
      <Heading>My reservations</Heading>
      {liveCheckoutConfigured() && <LiveReservationSummary renderReceipt={(value, serverNow, observedAt) => {
        const booking = receiptBooking(value);
        const status = liveReservationStatus(value, serverNow);
        const paid = value.hasPayment && value.paymentState === "SUCCEEDED";
        const open = () => {
          if (paid) {
            rememberPresentation({ value, observedAt });
            router.push({ pathname: "/my-locker", params: { id: booking.id, live: "1" } });
          } else router.push({ pathname: "/live-reservation", params: { id: booking.id } });
        };
        if (status === "active") return <ActiveCard booking={booking} now={serverNow} demo={false} onOpen={open} />;
        return <View style={styles.group}>
          <ReservationRow booking={booking} now={serverNow} past={status !== "upcoming"}
            label={status === "upcoming" ? "Upcoming" : paid && status === "expired" ? "Completed" : reservationLabel(value, 0)} onOpen={open} />
        </View>;
      }} />}
      {mode === "demo" && liveCheckoutConfigured() && <Text style={s.heading}>Demo reservations</Text>}

      {mode !== "demo" ? null : error ? (
        <>
          <Copy>{error}</Copy>
          <Button label="Retry" onPress={retry} />
        </>
      ) : !ready ? (
        <Copy>Loading reservations...</Copy>
      ) : bookings.length === 0 ? (
        <View style={s.card}>
          <Text style={s.heading}>No reservations yet</Text>
          <Copy>
            Find an available locker and make your first reservation.
          </Copy>
          <Button
            label="Find a locker"
            onPress={() => router.navigate("/discover")}
          />
        </View>
      ) : (
        <>
          {active.map((booking) => (
            <ActiveCard
              key={booking.id}
              booking={booking}
              now={now}
              demo={mode === "demo"}
            />
          ))}

          {upcoming.length > 0 && (
            <>
              <View style={s.between}>
                <Text style={s.heading}>Upcoming</Text>
                <Text style={styles.window}>
                  {upcoming.length} {upcoming.length === 1
                    ? "reservation" : "reservations"}
                </Text>
              </View>

              {upcoming.map((booking) => (
                <View key={booking.id} style={styles.group}>
                  <ReservationRow booking={booking} now={now} />
                </View>
              ))}
            </>
          )}

          {past.length > 0 && (
            <>
              <Text style={s.heading}>Past reservations</Text>

              <View style={styles.group}>
                {past.map((booking, i) => (
                  <View key={booking.id}>
                    {i > 0 && <View style={s.divider} />}
                    <ReservationRow
                      booking={booking}
                      now={now}
                      past
                    />
                  </View>
                ))}
              </View>
            </>
          )}
        </>
      )}

      {mode === "demo" && <Text style={styles.disclaimer}>
        Demo reservations · No physical access
      </Text>}
    </Page>
  );
}

const styles = StyleSheet.create({
  activeCard: {
    backgroundColor: c.red,
    borderRadius: 26,
    padding: 20,
    gap: 18,
  },
  activeDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: "white",
  },
  activeCaption: {
    color: "#F1D9DF",
    fontSize: 14,
  },
  lockerCode: {
    fontSize: 36,
    fontWeight: "700",
    color: "white",
    letterSpacing: -1,
  },
  ring: {
    width: 92,
    height: 92,
    alignItems: "center",
    justifyContent: "center",
    gap: 2,
  },
  ringValue: {
    color: "white",
    fontWeight: "700",
    fontSize: 18,
    fontVariant: ["tabular-nums"],
  },
  ringCaption: {
    color: "#F1D9DF",
    fontSize: 10,
  },
  activeDivider: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: "rgba(255,255,255,0.3)",
  },
  accessButton: {
    backgroundColor: "white",
    borderRadius: 28,
    minHeight: 52,
    paddingHorizontal: 14,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 10,
  },
  accessText: {
    color: c.red,
    fontWeight: "600",
    fontSize: 16,
  },
  group: {
    borderRadius: 20,
    backgroundColor: "white",
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: c.line,
    overflow: "hidden",
  },
  reservationRow: {
    flexDirection: "row",
    alignItems: "center",
    padding: 14,
    gap: 12,
  },
  iconBox: {
    width: 46,
    height: 46,
    borderRadius: 14,
    backgroundColor: c.rose,
    alignItems: "center",
    justifyContent: "center",
  },
  location: {
    fontSize: 13,
    color: c.sub,
  },
  window: {
    fontSize: 12,
    color: c.sub,
  },
  disclaimer: {
    fontSize: 11,
    color: c.sub,
    textAlign: "center",
    paddingVertical: 4,
  },
});
