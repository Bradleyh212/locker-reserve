import { requireOptionalNativeModule } from "expo";
import { useLayoutEffect, useState } from "react";
import { Animated, PanResponder, Platform, StyleSheet, Text, View } from "react-native";
import { LockKeyhole } from "lucide-react-native";
import { useVisualPreferences, webTouch } from "./glass";
import { createUnlockGesture } from "./unlock-gesture";
import { c } from "./ui";

const haptics = Platform.OS === "ios"
  ? requireOptionalNativeModule<{ completed: () => Promise<void> }>("LockerUnlockFeedback")
  : null;

type Props = {
  enabled?: boolean;
  busy?: boolean;
  label?: string;
  onComplete: (gestureAt: number) => void;
  onDragChange: (dragging: boolean) => void;
  onAccessibleRequest: () => void;
  onInvalidated?: () => void;
};

type ResponderOptions = Props & { enabled: boolean; busy: boolean; travel: number; reduceMotion: boolean };

function createResponder(position: Animated.Value, options: ResponderOptions) {
  const gesture = createUnlockGesture();
  let current = options;

  function settle(to: number, done?: () => void) {
    position.stopAnimation();
    if (current.reduceMotion) {
      position.setValue(to);
      done?.();
      return;
    }
    Animated.timing(position, {
      toValue: to, duration: to === 1 ? 130 : 170, useNativeDriver: Platform.OS !== "web",
    }).start(({ finished }) => { if (finished) done?.(); });
  }

  const responder = PanResponder.create({
    onStartShouldSetPanResponder: () => current.enabled && !current.busy && current.travel > 0,
    onPanResponderGrant: () => {
      position.stopAnimation();
      position.setValue(0);
      gesture.start(current.travel);
      current.onDragChange(true);
    },
    onPanResponderMove: (_, event) => {
      if (current.enabled) position.setValue(gesture.progress(event.dx));
    },
    onPanResponderRelease: (_, event) => {
      const at = performance.now();
      const completed = gesture.release(event.dx, current.enabled);
      current.onDragChange(false);
      if (!completed) { settle(0); return; }
      settle(1, () => {
        if (!current.busy) settle(0);
      });
      void haptics?.completed().catch(() => {});
      current.onComplete(at);
    },
    onPanResponderTerminate: () => {
      gesture.cancel();
      current.onDragChange(false);
      settle(0);
    },
    onPanResponderTerminationRequest: () => false,
    onShouldBlockNativeResponder: () => true,
  });
  return {
    handlers: responder.panHandlers,
    configure(next: ResponderOptions) {
      const previous = current;
      current = next;
      if ((!next.enabled || previous.travel !== next.travel) && gesture.cancel()) {
        next.onDragChange(false);
        next.onInvalidated?.();
        settle(0);
      } else if (previous.busy && !next.busy) {
        settle(0);
      }
    },
    clear() {
      position.stopAnimation();
      if (gesture.cancel()) current.onDragChange(false);
    },
  };
}

export function UnlockSlider(props: Props) {
  const { enabled = true, busy = false, label = "Slide to unlock" } = props;
  const { reduceMotion } = useVisualPreferences();
  const [width, setWidth] = useState(0);
  const [position] = useState(() => new Animated.Value(0));
  const travel = Math.max(0, width - 52);
  const [responder] = useState(() => createResponder(position, { ...props, enabled, busy, travel, reduceMotion }));
  useLayoutEffect(() => responder.configure({ ...props, enabled, busy, travel, reduceMotion }));
  useLayoutEffect(() => () => responder.clear(), [responder]);

  return (
    <View style={[styles.track, !enabled && !busy && styles.disabled, webTouch("pan-y")]}
      onLayout={event => setWidth(event.nativeEvent.layout.width)}>
      {enabled
        ? <Animated.Text style={[styles.label, { opacity: position.interpolate({
          inputRange: [0, 0.8], outputRange: [1, 0], extrapolate: "clamp",
        }) }]}>{label}</Animated.Text>
        : <Text numberOfLines={2} style={[styles.label, !busy && styles.disabledLabel]}>{label}</Text>}
      <Animated.View
        {...responder.handlers}
        accessible
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityState={{ disabled: !enabled, busy }}
        accessibilityHint={enabled ? "Drag fully right, or activate to open confirmation." : undefined}
        accessibilityActions={enabled ? [{ name: "activate", label: "Open unlock confirmation" }] : []}
        onAccessibilityAction={event => {
          if (enabled && event.nativeEvent.actionName === "activate") props.onAccessibleRequest();
        }}
        style={[styles.thumb, webTouch("none"), { transform: [{ translateX: position.interpolate({
          inputRange: [0, 1], outputRange: [0, travel],
        }) }] }]}
      >
        <LockKeyhole size={20} color={enabled || busy ? c.red : c.sub} />
      </Animated.View>
    </View>
  );
}

export function DisabledUnlock({ label }: { label: string }) {
  return <UnlockSlider enabled={false} label={label}
    onComplete={() => {}} onDragChange={() => {}} onAccessibleRequest={() => {}} />;
}

const styles = StyleSheet.create({
  track: {
    height: 52, borderRadius: 26, backgroundColor: c.red,
    alignItems: "center", justifyContent: "center", overflow: "hidden",
  },
  disabled: { backgroundColor: "#DEDAD5" },
  label: { color: "white", fontSize: 14, fontWeight: "600", paddingHorizontal: 52, textAlign: "center" },
  disabledLabel: { color: c.sub },
  thumb: {
    position: "absolute", left: 4, top: 4, width: 44, height: 44, borderRadius: 22,
    backgroundColor: "white", alignItems: "center", justifyContent: "center",
  },
});
