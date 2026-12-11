import { useEffect, useMemo, useState } from "react";
import {
  Animated,
  PanResponder,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { LockKeyhole } from "lucide-react-native";
import { useSlide, clamp } from "./slider-motion";
import { webTouch } from "./glass";
import { c } from "./ui";

export function UnlockSlider({
  onComplete,
  onAccessibleRequest,
  onDragChange,
}: {
  onComplete: () => void;
  onDragChange: (dragging: boolean) => void;
  onAccessibleRequest: () => void;
}) {
  const [width, setWidth] = useState(0);
  const { value, settle } = useSlide(0);
  const distance = Math.max(1, width - 60);

  const gesture = useMemo(() => PanResponder.create({
    onStartShouldSetPanResponder: () => width > 60,

    onPanResponderGrant: () => {
      onDragChange(true);
      value.stopAnimation();
      value.setValue(0);
    },

    onPanResponderMove: (_, g) => {
      value.setValue(clamp(g.dx / distance));
    },

    onPanResponderRelease: (_, g) => {
      onDragChange(false);
      settle(0);

      if (width > 60 && g.dx / distance >= 0.95) {
        onComplete();
      }
    },

    onPanResponderTerminate: () => {
      onDragChange(false);
      settle(0);
    },
    onPanResponderTerminationRequest: () => false,
    onShouldBlockNativeResponder: () => true,
  }), [width, distance, value, settle, onComplete, onDragChange]);

  useEffect(() => {
    return () => onDragChange(false);
  }, [onDragChange]);

  return (
    <View
      style={[styles.track, webTouch("pan-y")]}
      onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
    >
      <Animated.Text
        style={[
          styles.label,
          {
            opacity: value.interpolate({
              inputRange: [0, 0.8],
              outputRange: [1, 0],
              extrapolate: "clamp",
            }),
          },
        ]}
      >
        Slide to unlock
      </Animated.Text>

      <Animated.View
        {...gesture.panHandlers}
        accessible
        accessibilityRole="button"
        accessibilityLabel="Slide to unlock"
        accessibilityHint="Drag fully right, or use the confirmation action."
        accessibilityActions={[
          { name: "activate", label: "Open demo unlock confirmation" },
        ]}
        onAccessibilityAction={(e) => {
          if (e.nativeEvent.actionName === "activate") {
            onAccessibleRequest();
          }
        }}
        style={[
          styles.thumb,
          webTouch("none"),
          {
            transform: [{
              translateX: value.interpolate({
                inputRange: [0, 1],
                outputRange: [0, distance],
              }),
            }],
          },
        ]}
      >
        <LockKeyhole size={24} color={c.red} />
      </Animated.View>
    </View>
  );
}

export function DisabledUnlock({ label }: { label: string }) {
  return (
    <View
      accessibilityState={{ disabled: true }}
      style={[styles.track, { backgroundColor: "#DEDAD5" }]}
    >
      <Text style={[styles.label, { color: c.sub }]}>{label}</Text>
      <View style={styles.thumb}>
        <LockKeyhole size={24} color={c.sub} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  track: {
    height: 60,
    borderRadius: 30,
    backgroundColor: c.red,
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
  },
  label: {
    color: "white",
    fontSize: 15,
    fontWeight: "600",
    paddingHorizontal: 60,
    textAlign: "center",
  },
  thumb: {
    position: "absolute",
    left: 4,
    top: 4,
    width: 52,
    height: 52,
    borderRadius: 26,
    backgroundColor: "white",
    alignItems: "center",
    justifyContent: "center",
  },
});
