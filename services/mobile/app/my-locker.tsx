import { useHoldClock } from "../src/live-reservation-summary";
import { useLiveDigitalKey } from "../src/live-digital-key";
import { canUnlock, freshDoor, mayReplaceKey, remainingBound } from "../src/live-access-contract";
import { liveCheckoutConfigured } from "../src/live-hold-storage";
import { liveReservationStatus, receiptBooking, serverTime } from "../src/live-checkout-state";
import { useSession } from "../src/session";
import { Pressable,
  Image,
  Text,
  View,
  useWindowDimensions,
} from "react-native";
import { useSaved } from "../src/saved";
import { Bookmark } from "lucide-react-native";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { useLocalSearchParams } from "expo-router";
import Svg, { Circle } from "react-native-svg";
import {
  hour,
  reservationStatus,
  dateLabel,
  timeLabel,
  lockerDisplayCode,
} from "../src/model";
import {
  Button, c, Copy, Heading, Page, s,
} from "../src/ui";
import {
  UnlockSlider,
  DisabledUnlock,
} from "../src/unlock-slider";

function countdown(ms: number) {
  const seconds = Math.max(0, Math.ceil(ms / 1000));
  return [
    Math.floor(seconds / 3600),
    Math.floor((seconds % 3600) / 60),
    seconds % 60,
  ].map((n) => String(n).padStart(2, "0")).join(":");
}

export default function MyLocker() {
  const saved = useSaved();
  const { width, height } = useWindowDimensions();
  const [bodyHeight, setBodyHeight] = useState(0);

  const artworkSpace = Math.max(
    180,
    (bodyHeight || height * 0.62) - 154
  );

  const logoSize = Math.min(
    280, width - 44, Math.floor(artworkSpace * 0.55)
  );

  const ringSize = Math.min(
    210, width - 44, Math.floor(artworkSpace * 0.45)
  );
  const { id, live } = useLocalSearchParams<{ id: string; live?: string }>();
  const isLive = live === "1";
  const [screenStart] = useState(() => performance.now());
  const artworkReported = useRef(false);
  const reportArtwork = () => {
    if (isLive && __DEV__ && !artworkReported.current) {
      artworkReported.current = true;
      console.info("My Locker · artwork loaded (ms)", Math.round(performance.now() - screenStart));
    }
  };
  const digital = useLiveDigitalKey(isLive && liveCheckoutConfigured() ? id : undefined);
  const { bookings, ready, error, mode } = useSession();

  const liveReceipt = digital.presentation;
  const booking = isLive ? (liveReceipt ? receiptBooking(liveReceipt.value) : undefined)
    : bookings.find((b) => b.id === id);
  const { wall: now, monotonic } = useHoldClock();
  const [simulatedId, setSimulatedId] = useState("");
  const [confirmId, setConfirmId] = useState("");
  const [dragging, setDragging] = useState(false);

  const simulateUnlock = useCallback(() => {
    const current = Date.now();
    setConfirmId("");

    if (
      !isLive &&
      booking &&
      mode === "demo" &&
      ready &&
      !error &&
      reservationStatus(booking, current) === "active"
    ) {
      setSimulatedId(booking.id);
    }
  }, [booking, mode, ready, error, isLive]);

  const requestConfirmation = useCallback(() => {
    if (booking) setConfirmId(booking.id);
  }, [booking]);

  const [expiryTick, setExpiryTick] = useState(0);
  const keyState = digital.state;
  useEffect(() => {
    if (!keyState?.access) return;
    const { access, observedAt } = keyState;
    const now = performance.now();
    const timers = [access.door?.expiresAt, access.authorizationValidUntil]
      .map(until => observedAt + remainingBound(access, until) - now)
      .map(delay => setTimeout(() => setExpiryTick(performance.now()), Math.max(0, Math.ceil(delay))));
    return () => timers.forEach(clearTimeout);
  }, [keyState]);
  // Include the render time when a response lands after its server deadline.
  const accessClock = Math.max(expiryTick, monotonic, keyState?.verifiedAt ?? 0);

  if (!booking || (!isLive && (!ready || error))) {
    return (
      <Page back discoveryNav={false}>
        <Heading>My Locker</Heading>
        {isLive && <Image onLoad={reportArtwork} accessible={false} source={require("../assets/locker-mark.png")}
          resizeMode="contain" style={{ width: logoSize, height: logoSize, alignSelf: "center" }} />}
        <Copy>
          {isLive ? digital.message || "Checking the reservation. Live access is unavailable until verified." : error || (ready
            ? "Reservation unavailable."
            : "Loading reservation...")}
        </Copy>
      </Page>
    );
  }

  const referenceNow = liveReceipt ? serverTime(liveReceipt.value, liveReceipt.observedAt, monotonic) : now;
  const status = liveReceipt ? liveReservationStatus(liveReceipt.value, referenceNow) : reservationStatus(booking, now);
  const end = booking.start + booking.hours * hour;

  const access = digital.state?.access;
  const command = digital.state?.command ?? access?.commands[0];
  const elapsed = digital.state ? Math.max(0, accessClock - digital.state.observedAt) : Infinity;
  const door = access ? freshDoor(access, elapsed) : "UNKNOWN";
  const receiving = !!command && !mayReplaceKey(command);
  const liveEnabled = !!(digital.state && access && liveCheckoutConfigured() && !digital.sending &&
    !receiving && canUnlock(process.env.EXPO_PUBLIC_API_BASE_URL ?? "", digital.state.reservation,
      access, digital.state.observedAt, accessClock));
  const enabled = isLive ? liveEnabled : status === "active" && mode === "demo";

  const remaining = Math.max(0, end - referenceNow);
  const progress = status === "active"
    ? Math.min(1, remaining / (booking.hours * hour))
    : 0;

  const circumference = 2 * Math.PI * 94;

  const timerLabel = status === "upcoming"
    ? "Access starts in"
    : status === "active"
      ? "Time remaining"
      : "Reservation ended";

  const timerValue = countdown(
    status === "upcoming"
      ? booking.start - referenceNow
      : status === "active"
        ? remaining
        : 0
  );


  const demoFooter = (
    <>
      {enabled ? (
        <>
          <UnlockSlider
            key={booking.id}
            onComplete={simulateUnlock}
            onDragChange={setDragging}
            onAccessibleRequest={requestConfirmation}
          />

          {confirmId === booking.id && (
            <View style={s.card}>
              <Copy>Simulate locker access?</Copy>
              <Button
                label="Confirm demo unlock"
                onPress={simulateUnlock}
              />
              <Button
                secondary
                label="Cancel"
                onPress={() => setConfirmId("")}
              />
            </View>
          )}
        </>
      ) : (
        <DisabledUnlock
          label={
            status === "upcoming"
              ? "Not yet available"
              : status === "expired"
                ? "Access expired"
                : "Demo mode required"
          }
        />
      )}

      {enabled && simulatedId === booking.id && (
        <Text accessibilityRole="alert" style={{
          color: c.green,
          textAlign: "center",
          fontWeight: "600",
        }}>
          Demo unlock simulated successfully.
        </Text>
      )}

      <Copy style={{ textAlign: "center", fontSize: 13 }}>
        Demo only. No physical unlock.
      </Copy>
    </>
  );

  const commandLabel: Record<string, string> = {
    PENDING: "Unlock request accepted",
    DELIVERY_ATTEMPTED: "Device delivery attempted",
    OUTPUT_PULSE_COMPLETED: "Device reported pulse completion",
    OUTCOME_UNKNOWN: "Unlock outcome unknown. Contact support.",
    REJECTED: "Unlock request rejected",
    FAILED: "Unlock request failed",
    EXPIRED: "Unlock request expired",
  };
  const accessLabel = digital.sending ? "Checking unlock request…"
    : status === "upcoming" ? "Access opens at your reservation start"
    : status !== "active" ? "Reservation is not eligible for access"
    : access?.code === "COOLDOWN" && access.retryAt
      ? `Try after ${timeLabel(Date.parse(access.retryAt))}`
      : receiving ? "Checking previous unlock request"
      : "Locker access is unavailable";

  const liveFooter = <>
    {liveEnabled ? <>
      <UnlockSlider key={booking.id} onComplete={() => void digital.unlock()}
        onDragChange={setDragging} onAccessibleRequest={requestConfirmation} />
      {confirmId === booking.id && <View style={s.card}>
        <Copy>Request locker access?</Copy>
        <Button label="Confirm unlock" onPress={() => { setConfirmId(""); void digital.unlock(); }} />
        <Button secondary label="Cancel" onPress={() => setConfirmId("")} />
      </View>}
    </> : <DisabledUnlock label={accessLabel} />}
    {!!command && <Copy>{commandLabel[command.status] ?? "Checking command status"}</Copy>}
    {door !== "UNKNOWN" && access?.door?.observedAt
      ? <Copy>Door observed {door.toLowerCase()} at {timeLabel(Date.parse(access.door.observedAt))}</Copy>
      : <Copy>Door state unknown</Copy>}
    {!!digital.message && <Copy>{digital.message}</Copy>}
  </>;

  return (
    <Page
      back
      discoveryNav={false}
      scrollEnabled={!enabled || !dragging}
      footer={isLive ? liveFooter : demoFooter}
      onContentHeightChange={setBodyHeight}
    >
      <View style={s.between}>
        <Heading>My Locker</Heading>
        {!isLive && <Pressable
          accessibilityRole="button"
          accessibilityLabel={
            saved.has(booking.locker, "demo")
              ? "Remove from saved lockers"
              : "Save locker"
          }
          accessibilityState={{
            selected: saved.has(booking.locker, "demo"),
            disabled: !saved.ready || saved.busy,
          }}
          disabled={!saved.ready || saved.busy}
          onPress={() => void saved.toggle(booking.locker, "demo")}
          style={{
            width: 44,
            height: 44,
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <Bookmark
            size={26}
            color={c.red}
            fill={saved.has(booking.locker, "demo") ? c.red : "none"}
          />
        </Pressable>}
      </View>
      {isLive && digital.refreshing && <Copy>Refreshing reservation and locker access…</Copy>}
      {!isLive && !!saved.error && <Copy>{saved.error}</Copy>}

      <View style={{
        alignItems: "center",
        gap: 8,
      }}>
        <View style={{
          width: logoSize,
          height: logoSize,
          borderRadius: 28,
          overflow: "hidden",
        }}>
          <Image
            onLoad={reportArtwork}
            accessible={false}
            source={require("../assets/locker-mark.png")}
            resizeMode="contain"
            style={{
              width: "100%",
              height: "100%",
            }}
          />

          <View style={{
            position: "absolute",
            top: "75.4%",
            left: "29%",
            right: "29%",
            height: "8.2%",
            alignItems: "center",
            justifyContent: "center",
          }}>
            <Text
              numberOfLines={1}
              adjustsFontSizeToFit
              style={{
                width: "100%",
                textAlign: "center",
                fontSize: logoSize * 0.075,
                fontWeight: "700",
                color: "white",
                includeFontPadding: false,
              }}
            >
              {lockerDisplayCode(booking.locker)}
            </Text>
          </View>
        </View>

        <Text style={{
          fontWeight: "600",
          fontSize: 14,
          color: status === "active" ? c.green : c.sub,
        }}>
          {"● "}
          {status === "active"
            ? "Reservation active"
            : status === "upcoming"
              ? "Upcoming reservation"
              : status === "cancelled" ? "Reservation cancelled"
              : status === "pending" || status === "unverified" ? "Reservation needs verification"
              : "Reservation expired"}
        </Text>
      </View>

      <View style={{
        alignSelf: "center",
        width: ringSize,
        height: ringSize,
        alignItems: "center",
        justifyContent: "center",
      }}>
        <Svg
          width={ringSize}
          height={ringSize}
          viewBox="0 0 200 200"
          style={{ position: "absolute" }}
        >
          <Circle
            cx={100}
            cy={100}
            r={94}
            stroke="#E5DCD6"
            strokeWidth={8}
            fill="none"
          />

          {progress > 0 && (
            <Circle
              cx={100}
              cy={100}
              r={94}
              stroke={c.red}
              strokeWidth={8}
              strokeLinecap="round"
              fill="none"
              strokeDasharray={[circumference, circumference]}
              strokeDashoffset={circumference * (1 - progress)}
              rotation={-90}
              origin="100, 100"
            />
          )}
        </Svg>

        <Text style={{
          fontSize: ringSize * 0.16,
          fontWeight: "700",
          fontVariant: ["tabular-nums"],
          color: c.ink,
        }}>
          {timerValue}
        </Text>

        <Text style={{
          fontSize: 13,
          color: c.sub,
          marginTop: 4,
        }}>
          {timerLabel}
        </Text>
      </View>

      <View style={{
        backgroundColor: c.rose,
        borderRadius: 20,
        padding: 12,
        alignItems: "center",
        gap: 4,
      }}>
        <Text style={{
          color: c.ink,
          fontWeight: "500",
          textAlign: "center",
        }}>
          {dateLabel(booking.start)}
          {" · "}
          {timeLabel(booking.start)} – {timeLabel(end)}
          {new Date(booking.start).toDateString() !==
            new Date(end).toDateString()
              ? " (next day)" : ""}
        </Text>
      </View>

    </Page>
  );
}
