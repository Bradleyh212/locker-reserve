import { useHoldClock } from "../src/live-reservation-summary";
import type { Sample } from "../src/live-payment";
import { useLiveDigitalKey } from "../src/live-digital-key";
import { canUnlock, currentCommand, freshDoor, mayReplaceKey, remainingBound, retryDelay, type Readiness } from "../src/live-access-contract";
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
  memo,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { router, Stack, useLocalSearchParams, usePreventRemove } from "expo-router";
import { ShortcutScreen } from "../src/shortcut-screen";
import type { Review, ReviewPhase } from "../src/shortcut-review";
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
  const { id, live, review } = useLocalSearchParams<{ id: string; live?: string; review?: string }>();
  if (review !== undefined) return (
    <ShortcutScreen key={review} sequence={review}>
      {(target, request) => <LockerView id={target} isLive review={request} />}
    </ShortcutScreen>
  );
  return <LockerView id={id} isLive={live === "1"} />;
}

function LockerView({ id, isLive, review }: { id: string; isLive: boolean; review?: Review }) {
  const [phase, setPhase] = useState<ReviewPhase>(() => review?.phase() ?? "ready");
  const busy = phase === "sending";
  usePreventRemove(busy);
  const dismissReview = () => {
    if (review?.dismiss(phase)) router.back();
  };
  const back = review ? !busy && dismissReview : true;
  const saved = useSaved();
  const { width, height, fontScale } = useWindowDimensions();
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
  const [clock, setClock] = useState(() => ({ wall: Date.now(), monotonic: performance.now() }));
  const tick = () => setClock({ wall: Date.now(), monotonic: performance.now() });
  const [simulatedId, setSimulatedId] = useState("");
  const [confirmId, setConfirmId] = useState("");
  const [dragging, setDragging] = useState(false);
  const [gestureCancelled, setGestureCancelled] = useState(false);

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

  function requestConfirmation() {
    if (booking) setConfirmId(booking.id);
  }

  const keyState = digital.state;
  useEffect(() => {
    if (!keyState?.access) return;
    const { access, observedAt } = keyState;
    const now = performance.now();
    const timers = [access.door?.expiresAt, access.output?.expiresAt, access.authorizationValidUntil]
      .map(until => observedAt + remainingBound(access, until) - now)
      .map(delay => setTimeout(tick, Math.max(0, Math.ceil(delay))));
    return () => timers.forEach(clearTimeout);
  }, [keyState]);
  const bookingStart = booking?.start;
  const bookingHours = booking?.hours;
  useEffect(() => {
    if (bookingStart === undefined || bookingHours === undefined) return;
    const now = liveReceipt ? serverTime(liveReceipt.value, liveReceipt.observedAt, performance.now()) : Date.now();
    const timers = [bookingStart, bookingStart + bookingHours * hour]
      .filter(at => at > now)
      .map(at => setTimeout(tick, Math.min(2147483647, at - now)));
    return () => timers.forEach(clearTimeout);
  }, [bookingStart, bookingHours, liveReceipt]);
  // Include the render time when a response lands after its server deadline.
  const accessClock = Math.max(clock.monotonic, keyState?.verifiedAt ?? 0);
  // Only the saved request can resolve this review, never another command
  // returned by the reservation's readiness check.
  const command = typeof phase === "object"
    ? (keyState?.key === phase.tracking ? keyState.command : null)
    : keyState && currentCommand(keyState);
  const traceId = command?.commandId;
  const traceStatus = command?.status;
  useEffect(() => {
    if (process.env.EXPO_PUBLIC_UNLOCK_TIMING === "1" && traceId)
      console.info("LockerReserve command feedback", { commandId: traceId, status: traceStatus,
        feedbackAt: performance.now() });
  }, [traceId, traceStatus]);

  if (!booking || (!isLive && (!ready || error))) {
    return (
      <Page back={back} showMenu={!review} discoveryNav={false}>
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

  const referenceNow = liveReceipt ? serverTime(liveReceipt.value, liveReceipt.observedAt, Math.max(accessClock, liveReceipt.observedAt)) : clock.wall;
  const status = liveReceipt ? liveReservationStatus(liveReceipt.value, referenceNow) : reservationStatus(booking, clock.wall);
  const end = booking.start + booking.hours * hour;

  const access = digital.state?.access;
  const elapsed = digital.state ? Math.max(0, accessClock - digital.state.observedAt) : Infinity;
  const door = access ? freshDoor(access, elapsed) : "UNKNOWN";
  const receiving = !!command && !mayReplaceKey(command);
  const liveEnabled = !!(digital.state && access && liveCheckoutConfigured() && !digital.sending &&
    canUnlock(process.env.EXPO_PUBLIC_API_BASE_URL ?? "", digital.state.reservation,
      access, digital.state.observedAt, accessClock, digital.state.command));
  const enabled = isLive ? liveEnabled : status === "active" && mode === "demo";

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
    OUTCOME_UNKNOWN: command?.acknowledged
      ? "Previous unlock reviewed. Its outcome is still unknown."
      : "Unlock outcome unknown. Contact support.",
    REJECTED: "Unlock request rejected",
    FAILED: "Unlock request failed",
    EXPIRED: "Unlock request expired",
  };
  const outputActive = access?.output?.state === "ACTIVE" && elapsed < remainingBound(access, access.output.expiresAt);
  const accessLabel = digital.sending ? "Sending unlock request…"
    : status === "upcoming" ? "Access opens at reservation start"
    : status !== "active" ? "Reservation is not eligible for access"
    : access?.code === "COOLDOWN" ? "Locker cooling down"
    : !access ? "Checking locker access…"
    : receiving && command.status === "OUTCOME_UNKNOWN" ? "Awaiting review"
    : receiving ? "Checking unlock outcome"
    : outputActive ? "Waiting for locker to reset"
    : door === "OPEN" ? "Close the locker door"
    : door === "UNKNOWN" ? "Door status unverified"
    : "Locker access is unavailable";

  const checking = "Checking saved request. No automatic retry.";
  const reviewMessage = busy ? "Preparing and sending unlock request…"
    : phase === "not-sent" ? "Request not sent. Start a new Siri review."
    : typeof phase === "object" ? (
      !command || command.status === "PENDING" || command.status === "DELIVERY_ATTEMPTED"
        ? checking
        : commandLabel[command.status] ?? checking
    ) : "";

  const liveFooter = <>
    {review ? <>
      <Stack.Screen options={{ gestureEnabled: phase !== "ready" && !busy }} />
      {phase === "ready" && <Button
        label={liveEnabled ? `Confirm unlock · ${lockerDisplayCode(booking.locker)}` : accessLabel}
        disabled={!liveEnabled || !review.valid()}
        onPress={() => {
          if (!liveEnabled) return;
          void review.confirm(gate => digital.unlock(performance.now(), gate), setPhase);
        }}
      />}
      <Button secondary label={phase === "ready" ? "Cancel" : "Done"}
        disabled={busy} onPress={dismissReview} />
    </> : <UnlockSlider key={booking.id} enabled={liveEnabled} busy={digital.sending}
      label={liveEnabled ? "Slide to unlock" : accessLabel}
      onComplete={at => { setGestureCancelled(false); void digital.unlock(at); }}
      onDragChange={dragging => { setDragging(dragging); if (dragging) setGestureCancelled(false); }}
      onInvalidated={() => { setGestureCancelled(true); setConfirmId(""); }}
      onAccessibleRequest={requestConfirmation} />}
    {!review && liveEnabled && confirmId === booking.id && <View style={s.card}>
      <Copy>Request locker access?</Copy>
      <Button label="Confirm unlock" onPress={() => { setConfirmId(""); setGestureCancelled(false); void digital.unlock(); }} />
      <Button secondary label="Cancel" onPress={() => setConfirmId("")} />
    </View>}
    <View style={{ height: 58 * Math.max(1, fontScale) }}>
      <Text numberOfLines={2} style={{ color: c.sub, fontSize: 13 }} accessibilityLiveRegion="polite">
        {reviewMessage || digital.message || (digital.sending ? "" :
          command?.status === "OUTCOME_UNKNOWN" ? commandLabel.OUTCOME_UNKNOWN :
          gestureCancelled ? "Slide canceled because locker access changed." :
          outputActive ? "Output observed active" :
          command ? commandLabel[command.status] ?? "Checking command status" : "")}
      </Text>
      {access?.retryAt && digital.state
        ? <RetryCountdown access={access} receivedAt={digital.state.accessReceivedAt} />
        : <Text numberOfLines={1} style={{ color: c.sub, fontSize: 13 }}>
          {door === "UNKNOWN" ? "Door state unknown" : `Door observed ${door.toLowerCase()}`}
        </Text>}
    </View>
  </>;

  return (
    <Page
      back={back}
      showMenu={!review}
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

      <ReservationCountdown ringSize={ringSize} start={booking.start} hours={booking.hours}
        status={status} receipt={liveReceipt} />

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


const ReservationCountdown = memo(function ReservationCountdown({ ringSize, start, hours, status, receipt }: {
  ringSize: number; start: number; hours: number; status: string; receipt?: Sample;
}) {
  const { wall, monotonic } = useHoldClock();
  const referenceNow = receipt ? serverTime(receipt.value, receipt.observedAt, monotonic) : wall;
  const end = start + hours * hour;
  const remaining = Math.max(0, end - referenceNow);
  const progress = status === "active"
    ? Math.min(1, remaining / (hours * hour))
    : 0;

  const circumference = 2 * Math.PI * 94;

  const timerLabel = status === "upcoming"
    ? "Access starts in"
    : status === "active"
      ? "Time remaining"
      : "Reservation ended";

  const timerValue = countdown(
    status === "upcoming"
      ? start - referenceNow
      : status === "active"
        ? remaining
        : 0
  );


  return (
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
              transform="rotate(-90 100 100)"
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

  );
});

const RetryCountdown = memo(function RetryCountdown({ access, receivedAt }: {
  access: Readiness; receivedAt: number;
}) {
  const { monotonic } = useHoldClock();
  const delay = retryDelay(access, receivedAt, monotonic);
  return <Text numberOfLines={1} style={{ color: c.sub, fontSize: 13 }}>
    {delay > 0 ? `Try again in ${Math.ceil(delay / 1000)}s` : "Checking retry eligibility…"}
  </Text>;
});
