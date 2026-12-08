import { webTouch } from "./glass";
import { useState } from "react";
import { LockerPicker } from "./locker-picker";
import {
  Animated,
  LayoutAnimation,
  Platform,
  Image,
  type GestureResponderEvent,
  PanResponder,
  Pressable,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { StatusBar } from "expo-status-bar";
import { ExplorerMenu } from "./explorer-menu";
import { MapListSwitch } from "./map-list-switch";
import { useSlide } from "./slider-motion";
import { useSession } from "./session";
import { available, validSlot } from "./model";

// Coordinates in the 402 × 874 Figma campus drawing. Locations are illustrative.
const places = [
  { name: "Morisset Library", x: 206, y: 243 },
  { name: "Arts Building", x: 114, y: 310 },
  { name: "University Centre", x: 252, y: 378 },
  { name: "STEM Complex", x: 271, y: 516 },
];
const footprints = [
  [83, 180, 57, 91],
  [177, 179, 129, 86],
  [337, 182, 62, 112],
  [85, 332, 56, 132],
  [175, 336, 78, 136],
  [266, 337, 39, 49],
  [337, 333, 65, 129],
  [176, 505, 128, 112],
  [337, 505, 65, 120],
  [79, 510, 58, 42],
  [181, 668, 124, 100],
];
const pct = (value: number, base: number): `${number}%` =>
  `${(100 * value) / base}%`;

const limit = 48;
function createMapPan() {
  const pan = new Animated.ValueXY();
  let offset = { x: 0, y: 0 };
  let start = offset;
  let didPan = false;
  const responder = PanResponder.create({
    onStartShouldSetPanResponderCapture: () => {
      didPan = false;
      return false;
    },
    onMoveShouldSetPanResponderCapture: (_, g) => Math.hypot(g.dx, g.dy) > 8,
    onPanResponderGrant: () => {
      start = offset;
      didPan = true;
    },
    onPanResponderMove: (_, g) => {
      const bound = (n: number) => Math.max(-limit, Math.min(limit, n));
      offset = { x: bound(start.x + g.dx), y: bound(start.y + g.dy) };
      pan.setValue(offset);
    },
  });
  // On web a completed drag can still emit a click. Keep keyboard clicks usable.
  const allowsPress = ({ nativeEvent }: GestureResponderEvent) =>
    !didPan || ("detail" in nativeEvent && nativeEvent.detail === 0);
  return { pan, gesture: responder.panHandlers, allowsPress };
}
function CampusDrawing({
  place,
  onPlace,
}: {
  place: string | null;
  onPlace: (value: string | null) => void;
}) {
  const [{ pan, gesture, allowsPress }] = useState(createMapPan);
  return (
    <View
      style={[
        StyleSheet.absoluteFill,
        { overflow: "hidden", ...webTouch("none") },
      ]}
      {...gesture}
    >
      <Animated.View
        style={{
          position: "absolute",
          left: -limit,
          right: -limit,
          top: -limit,
          bottom: -limit,
          transform: pan.getTranslateTransform(),
        }}
      >
        <Pressable
          testID="map-background"
          accessible={false}
          onPress={(event) => {
            if (allowsPress(event)) onPlace(null);
          }}
          style={StyleSheet.absoluteFill}
        />
        <View pointerEvents="none" style={StyleSheet.absoluteFill}>
          <Image
            accessible={false}
            source={require("../assets/map-base.png")}
            style={styles.base}
            resizeMode="stretch"
          />
          {footprints.map(([x, y, w, h]) => (
            <View
              key={x + "-" + y}
              style={[
                styles.building,
                {
                  left: pct(x, 402),
                  top: pct(y, 874),
                  width: pct(w, 402),
                  height: pct(h, 874),
                },
              ]}
            />
          ))}
          <Text style={[styles.street, { left: "41%", top: "15.5%" }]}>
            LAURIER AVENUE E
          </Text>
          <Text style={[styles.street, { right: "1%", top: "28%" }]}>
            COPERNICUS
          </Text>
          <Text style={[styles.landmark, { left: "49%", top: "31%" }]}>
            Morisset Library
          </Text>
          <Text style={[styles.landmark, { left: "46%", top: "46%" }]}>
            University{"\n"}Centre
          </Text>
        </View>
        {places.map((p) => (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={"Select " + p.name}
            accessibilityState={{ selected: p.name === place }}
            key={p.name}
            onPress={(event) => {
              if (allowsPress(event)) onPlace(place === p.name ? null : p.name);
            }}
            style={[styles.pin, { left: pct(p.x, 402), top: pct(p.y, 874) }]}
          >
            {place === p.name && (
              <Image
                accessible={false}
                source={require("../assets/map-halo.png")}
                style={styles.halo}
              />
            )}
            <Image
              accessible={false}
              source={require("../assets/map-pin.png")}
              style={{ width: 42, height: 52 }}
            />
          </Pressable>
        ))}
      </Animated.View>
    </View>
  );
}

export function Campus() {
  const { height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const { mode, slot, bookings, ready, error } = useSession();
  const [list, setList] = useState(false);
  const [expanded, setExpanded] = useState(false);

  function expand(next: boolean) {
    if (Platform.OS !== "web") {
      LayoutAnimation.configureNext(
        LayoutAnimation.Presets.easeInEaseOut
      );
    }
    setExpanded(next);
  }
  const [place, setPlace] = useState<string | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const { value, settle } = useSlide(0);
  const count =
    mode === "demo" && ready && !error && validSlot(slot)
      ? available(slot, bookings).filter((l) => l.location === preview).length
      : null;
  function select(next: string | null) {
    if (expanded) {
      expand(false);
      if (!next) return;
    }
    setPlace(next);
    if (next) {
      setPreview(next);
      settle(1);
    } else settle(0, () => setPreview(null));
  }
  const sideLeft = Math.max(20, insets.left + 8),
    sideRight = Math.max(20, insets.right + 8);
  return (
    <View style={styles.screen}>
      <StatusBar style="dark" />
      <View
        style={[StyleSheet.absoluteFill, list && { display: "none" }]}
        accessibilityElementsHidden={list}
        importantForAccessibility={list ? "no-hide-descendants" : "auto"}
      >
        <CampusDrawing place={place} onPlace={select} />
      </View>
      {list && (
        <View
          testID="campus-list"
          style={StyleSheet.absoluteFill}
          accessibilityLabel="Campus locker list"
        />
      )}
      <View
        pointerEvents="box-none"
        style={[
          styles.header,
          {
            top: Math.max(16, insets.top + 8),
            left: sideLeft,
            right: sideRight,
          },
        ]}
      >
        <ExplorerMenu />
        <ExplorerMenu account />
      </View>
      <View
        pointerEvents="box-none"
        style={[
          styles.footer,
          {
            bottom: Math.max(16, insets.bottom + 8),
            left: sideLeft,
            right: sideRight,
          },
        ]}
      >
        {!list && preview && (
          <Animated.View
            pointerEvents={place ? "auto" : "none"}
            accessibilityElementsHidden={!place}
            style={[
              styles.card,
              {
                opacity: value,
                transform: [
                  {
                    translateY: value.interpolate({
                      inputRange: [0, 1],
                      outputRange: [10, 0],
                    }),
                  },
                ],
              },
            ]}
          >
            {preview === "University Centre" && height > 520 && (
              <Image
                accessible={false}
                source={require("../assets/campus.jpg")}
                style={[
                  styles.photo,
                  expanded && { height: 130 },
                ]}
              />
            )}
            <Text accessibilityRole="header" style={styles.place}>
              {preview}
            </Text>
            {count !== null && (
              <Text style={styles.description}>
                {count === 0
                  ? "No lockers available"
                  : count +
                    " " +
                    (count === 1 ? "locker" : "lockers") +
                    " available"}
              </Text>
            )}
            {expanded ? (
              <>
                <LockerPicker
                  key={preview}
                  location={preview}
                  maxHeight={Math.max(
                    120,
                    height - insets.top - insets.bottom - 340
                  )}
                />
                <Pressable
                  accessibilityRole="button"
                  onPress={() => expand(false)}
                  style={{ alignItems: "center", padding: 6 }}
                >
                  <Text style={styles.description}>Collapse</Text>
                </Pressable>
              </>
            ) : (
              <Pressable
                accessibilityRole="button"
                onPress={() => expand(true)}
                style={styles.button}
              >
                <Text style={styles.buttonText}>
                  Choose a locker
                </Text>
              </Pressable>
            )}
          </Animated.View>
        )}
        <MapListSwitch
          list={list}
          onChange={(next) => {
            if (expanded) expand(false);
            setList(next);
          }}
        />
      </View>
    </View>
  );
}
const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: "#F7F5F2" },
  base: { position: "absolute", width: "100%", height: "100%" },
  building: {
    position: "absolute",
    backgroundColor: "#DCD5CF",
    borderColor: "#F9F6F2",
    borderWidth: 2,
    borderRadius: 6,
  },
  street: { position: "absolute", fontSize: 10, color: "#716B65" },
  landmark: {
    position: "absolute",
    fontSize: 12,
    color: "#716B65",
    textAlign: "center",
  },
  pin: {
    position: "absolute",
    width: 48,
    height: 54,
    marginLeft: -24,
    marginTop: -27,
    alignItems: "center",
    justifyContent: "center",
  },
  halo: { position: "absolute", width: 62, height: 62 },

  header: {
    position: "absolute",
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  footer: { position: "absolute", alignSelf: "center", maxWidth: 560, gap: 12 },
  card: {
    backgroundColor: "#FFFEFD",
    borderRadius: 20,
    padding: 12,
    gap: 6,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: "#DCD5CF",
  },
  photo: { width: "100%", height: 88, borderRadius: 12 },
  place: { fontSize: 20, fontWeight: "600", color: "#252423" },
  description: { fontSize: 14, color: "#665F5A" },
  button: {
    marginTop: 2,
    minHeight: 48,
    borderRadius: 24,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#8F001A",
  },
  buttonText: { fontSize: 16, fontWeight: "600", color: "white" },
});
