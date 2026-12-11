import {
  createContext,
  useContext,
  useEffect,
  useState,
  type PropsWithChildren,
} from "react";
import {
  AccessibilityInfo,
  Animated,
  Platform,
  StyleSheet,
  View,
  type ViewStyle,
} from "react-native";
import {
  GlassView,
  isGlassEffectAPIAvailable,
  isLiquidGlassAvailable,
} from "expo-glass-effect";
import { requireOptionalNativeModule } from "expo";
import { BlurView, type BlurViewProps } from "expo-blur";
import Svg, { Defs, LinearGradient, Rect, Stop } from "react-native-svg";

const Preferences = createContext({
  reduceMotion: true,
  reduceTransparency: true,
});
export const useVisualPreferences = () => useContext(Preferences);

export function VisualPreferences({ children }: PropsWithChildren) {
  const [reduceMotion, motion] = useState(true);
  const [reduceTransparency, transparency] = useState(
    Platform.OS !== "android",
  );
  useEffect(() => {
    if (Platform.OS === "web" && typeof window.matchMedia === "function") {
      const m = window.matchMedia("(prefers-reduced-motion: reduce)");
      const t = window.matchMedia("(prefers-reduced-transparency: reduce)");
      const sync = () => {
        motion(m.matches);
        transparency(t.matches);
      };
      sync();
      m.addEventListener("change", sync);
      t.addEventListener("change", sync);
      return () => {
        m.removeEventListener("change", sync);
        t.removeEventListener("change", sync);
      };
    }
    let active = true;
    void AccessibilityInfo.isReduceMotionEnabled().then((v) => {
      if (active) motion(v);
    });
    const m = AccessibilityInfo.addEventListener("reduceMotionChanged", motion);
    if (Platform.OS === "ios")
      void AccessibilityInfo.isReduceTransparencyEnabled().then((v) => {
        if (active) transparency(v);
      });

    const t =
      Platform.OS === "ios"
        ? AccessibilityInfo.addEventListener(
            "reduceTransparencyChanged",
            transparency,
          )
        : undefined;
    return () => {
      active = false;
      m.remove();
      t?.remove();
    };
  }, []);
  return (
    <Preferences.Provider value={{ reduceMotion, reduceTransparency }}>
      {children}
    </Preferences.Provider>
  );
}
const nativeGlass =
  Platform.OS === "ios" &&
  !!requireOptionalNativeModule("ExpoGlassEffect") &&
  isGlassEffectAPIAvailable() &&
  isLiquidGlassAvailable();
export function DrawerBackdrop({
  progress,
  blurTarget,
}: {
  progress: Animated.Value;
  blurTarget: BlurViewProps["blurTarget"];
}) {
  const { reduceTransparency } = useVisualPreferences();
  const webBlur =
    Platform.OS === "web" && !reduceTransparency
      ? ({
          backdropFilter: "blur(16px)",
          WebkitBackdropFilter: "blur(16px)",
        } as ViewStyle)
      : undefined;
  return (
    <Animated.View
      pointerEvents="none"
      accessible={false}
      testID="drawer-backdrop"
      style={[StyleSheet.absoluteFill, webBlur, { opacity: progress }]}
    >
      {Platform.OS !== "web" && !reduceTransparency && (
        <BlurView
          intensity={70}
          tint="systemThinMaterialLight"
          blurTarget={Platform.OS === "android" ? blurTarget : undefined}
          blurMethod="dimezisBlurViewSdk31Plus"
          style={StyleSheet.absoluteFill}
        />
      )}
      <View
        style={[
          StyleSheet.absoluteFill,
          {
            backgroundColor: reduceTransparency
              ? "rgba(26,21,23,.48)"
              : "rgba(26,21,23,.10)",
          },
        ]}
      />
    </Animated.View>
  );
}

// Tint only the surface so the map can show through without fading menu labels.
export function DrawerSurface() {
  const { reduceTransparency } = useVisualPreferences();
  const frosted = nativeGlass || Platform.OS === "web";
  return (
    <View
      aria-hidden
      pointerEvents="none"
      style={[
        StyleSheet.absoluteFill,
        reduceTransparency && { backgroundColor: "#F8F6F1" },
      ]}
    >
      {!reduceTransparency && (
        <Svg width="100%" height="100%">
          <Defs>
            <LinearGradient id="drawerWash" x1="0%" y1="0%" x2="100%" y2="0%">
              <Stop
                offset="0"
                stopColor="#FFFCF8"
                stopOpacity={frosted ? 0.10 : 0.83}
              />
              <Stop
                offset="0.68"
                stopColor="#FFFCF8"
                stopOpacity={frosted ? 0.2 : 0.69}
              />
              <Stop offset="1" stopColor="#FFFCF8" stopOpacity="0" />
            </LinearGradient>
          </Defs>
          <Rect width="100%" height="100%" fill="url(#drawerWash)" />
        </Svg>
      )}
    </View>
  );
}

export function Glass({
  radius,
  bubble = false,
  panel = false,
}: {
  radius: number;
  bubble?: boolean;
  panel?: boolean;
}) {
  const { reduceTransparency } = useVisualPreferences();
  const shape: ViewStyle = {
    ...StyleSheet.absoluteFill,
    borderRadius: radius,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: bubble ? "#C9BDBD" : "rgba(130,117,111,0.32)",
    overflow: "hidden",
  };
  if (nativeGlass && !reduceTransparency)
    return (
      <GlassView
        accessible={false}
        pointerEvents="none"
        colorScheme="light"
        glassEffectStyle={bubble ? "clear" : "regular"}
        tintColor={bubble ? "#FFFAF688" : "#FFFCF74D"}
        style={shape}
      />
    );
  const backgroundColor = reduceTransparency
    ? bubble
      ? "#FFFFFF"
      : "#EFECE9"
    : bubble
      ? "rgba(255,255,255,.86)"
      : panel
        ? "rgba(250,248,246,.94)"
        : "rgba(244,241,238,.78)";
  const blur =
    Platform.OS === "web" && !reduceTransparency
      ? { backdropFilter: "blur(20px) saturate(135%)" }
      : {};
  return (
    <View
      accessible={false}
      pointerEvents="none"
      style={[shape, { backgroundColor }, blur as ViewStyle]}
    />
  );
}

export function webTouch(action: "none" | "pan-y"): ViewStyle {
  return Platform.OS === "web" ? ({ touchAction: action } as ViewStyle) : {};
}
