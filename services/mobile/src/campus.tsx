import { webTouch, useVisualPreferences } from "./glass";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { LockerPicker } from "./locker-picker";
import { NativeCampusMap } from "./native-campus-map";
import { router, usePathname } from "expo-router";
import { DiscoveryList } from "./discovery-list";
import {
  Animated,
  Image,
  type GestureResponderEvent,
  PanResponder,
  Platform,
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
import { availabilityColor, availabilityLabel, availabilityState, available, lockerDisplayCode, testLockerId, testLockerLocation, validSlot } from "./model";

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
  const pathname = usePathname();
  const { height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const {
    mode, slot, bookings, ready, error, liveAvailability,
    discovery, setDiscoveryList,
  } = useSession();
  const { list, revision } = discovery;
  const [expanded, setExpanded] = useState(false);
  const { reduceMotion } = useVisualPreferences();

  const collapsedHeight = 50;

  const maxPickerHeight = Math.max(
    120,
    height - insets.top - insets.bottom - 340
  );

  const [bodyHeight] = useState(
    () => new Animated.Value(50)
  );

  const expandedRef = useRef(false);
  const measuredHeight = useRef(120);
  const targetHeight = useRef(50);
  const drag = useRef({ active: false, start: 50 });

  const getExpandedHeight = useCallback(
    () => Math.min(
      maxPickerHeight,
      Math.max(120, measuredHeight.current)
    ),
    [maxPickerHeight]
  );

  const settleBody = useCallback(
    (next: boolean, velocity = 0, force = false) => {
      const target = next ? getExpandedHeight() : 50;

      if (!force && targetHeight.current === target) return;

      targetHeight.current = target;
      bodyHeight.stopAnimation();

      if (reduceMotion) {
        bodyHeight.setValue(target);
        return;
      }

      Animated.spring(bodyHeight, {
        toValue: target,
        stiffness: 240,
        damping: 29,
        mass: 0.85,
        velocity: Math.max(-900, Math.min(900, velocity)),
        overshootClamping: true,
        useNativeDriver: false,
      }).start();
    },
    [bodyHeight, getExpandedHeight, reduceMotion]
  );

  const expand = useCallback(
    (next: boolean, velocity = 0) => {
      drag.current.active = false;
      expandedRef.current = next;
      setExpanded(next);
      settleBody(next, velocity, true);
    },
    [settleBody]
  );

  const measurePicker = useCallback(
    (contentHeight: number) => {
      measuredHeight.current = Math.ceil(contentHeight);

      if (expandedRef.current && !drag.current.active) {
        settleBody(true);
      }
    },
    [settleBody]
  );

  useEffect(() => {
    if (!drag.current.active) {
      settleBody(expandedRef.current, 0, true);
    }
  }, [settleBody]);

  const cardGesture = useMemo(
    // PanResponder callbacks access refs only during gesture events.
    // eslint-disable-next-line react-hooks/refs
    () => PanResponder.create({
      onMoveShouldSetPanResponder: (_, g) =>
        Math.abs(g.dy) > 6 &&
        Math.abs(g.dy) > Math.abs(g.dx),

      onPanResponderGrant: () => {
        drag.current.active = true;

        bodyHeight.stopAnimation((current) => {
          drag.current.start = current;
        });
      },

      onPanResponderMove: (_, g) => {
        const next = Math.max(
          50,
          Math.min(
            getExpandedHeight(),
            drag.current.start - g.dy
          )
        );

        bodyHeight.setValue(next);
      },

      onPanResponderRelease: (_, g) => {
        const open =
          g.dy < -55 ||
          (g.dy < -12 && g.vy < -0.55);

        const close =
          g.dy > 55 ||
          (g.dy > 12 && g.vy > 0.55);

        const next = open
          ? true
          : close
            ? false
            : expandedRef.current;

        expand(next, -g.vy * 1000);
      },

      onPanResponderTerminate: () => {
        expand(expandedRef.current);
      },

      onPanResponderTerminationRequest: () => true,
    }),
    [bodyHeight, getExpandedHeight, expand]
  );

  const [place, setPlace] = useState<string | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const { value, settle } = useSlide(0);
  const count =
    mode === "demo" && ready && !error && validSlot(slot)
      ? available(slot, bookings).filter((l) => l.location === preview).length
      : null;
  const physical = mode === "live" && preview === testLockerLocation;
  const physicalLocker = liveAvailability.rows.find((locker) => locker.id === testLockerId);
  const physicalState = availabilityState(testLockerId, liveAvailability.rows, liveAvailability.known, liveAvailability.owned);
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
        style={[
          StyleSheet.absoluteFill,
          list && (
            Platform.OS === "ios"
              ? { opacity: 0 }
              : { display: "none" }
          ),
        ]}
        pointerEvents={list ? "none" : "auto"}
        accessibilityElementsHidden={list}
        importantForAccessibility={list ? "no-hide-descendants" : "auto"}
      >
        {Platform.OS === "ios" ? (
          <NativeCampusMap
            active={!list && pathname === "/discover"}
            showDemo={mode === "demo"}
            onPlace={select}
          />
        ) : (
          <CampusDrawing place={place} onPlace={select} />
        )}
      </View>
      {list && (
        <View
          testID="campus-list"
          style={{
            position: "absolute",
            top: Math.max(16, insets.top + 8) + 64,
            bottom: Math.max(16, insets.bottom + 8) + 68,
            left: sideLeft,
            right: sideRight,
            maxWidth: 560,
            alignSelf: "center",
          }}
        >
          <DiscoveryList
            key={mode + ":" + revision}
            initialLocker={
              discovery.target?.mode === mode
                ? discovery.target.locker
                : undefined
            }
          />
        </View>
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
            <View
              {...cardGesture.panHandlers}
              style={[styles.dragArea, webTouch("none")]}
            >
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={
                  expanded ? "Collapse card" : "Expand card"
                }
                accessibilityState={{ expanded }}
                onPress={() => expand(!expanded)}
                style={styles.dragTarget}
              >
                <View style={styles.dragHandle} />
              </Pressable>
            </View>

            {preview === "University Centre" && height > 520 && (
              <Image
                accessible={false}
                source={require("../assets/campus.jpg")}
                style={styles.photo}
              />
            )}
            <Text accessibilityRole="header" style={styles.place}>
              {physical && physicalLocker ? lockerDisplayCode(physicalLocker) : preview}
            </Text>
            {physical && <Text style={{ color: availabilityColor[physicalState] }}>{availabilityLabel[physicalState]}</Text>}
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
            <Animated.View
              style={{
                height: bodyHeight,
                overflow: "hidden",
              }}
            >
              <Animated.View
                pointerEvents={expanded ? "auto" : "none"}
                accessibilityElementsHidden={!expanded}
                importantForAccessibility={
                  expanded ? "auto" : "no-hide-descendants"
                }
                style={[
                  styles.sheetLayer,
                  {
                    height: maxPickerHeight,
                    opacity: bodyHeight.interpolate({
                      inputRange: [collapsedHeight, 120],
                      outputRange: [0, 1],
                      extrapolate: "clamp",
                    }),
                  },
                ]}
              >
                <LockerPicker
                  key={preview}
                  location={preview}
                  maxHeight={maxPickerHeight}
                  onHeightChange={measurePicker}
                />
              </Animated.View>

              <Animated.View
                pointerEvents={expanded ? "none" : "auto"}
                accessibilityElementsHidden={expanded}
                importantForAccessibility={
                  expanded ? "no-hide-descendants" : "auto"
                }
                style={[
                  styles.sheetLayer,
                  {
                    opacity: bodyHeight.interpolate({
                      inputRange: [collapsedHeight, 80],
                      outputRange: [1, 0],
                      extrapolate: "clamp",
                    }),
                  },
                ]}
              >
                <Pressable
                  accessibilityRole="button"
                  onPress={() => physical && physicalState === "owned" && liveAvailability.owned ? router.push({ pathname: "/live-reservation", params: { id: liveAvailability.owned.id } }) : expand(true)}
                  style={styles.button}
                >
                  <Text style={styles.buttonText}>
                    {physical && physicalState === "owned" ? "Resume checkout" : "Choose a locker"}
                  </Text>
                </Pressable>
              </Animated.View>
            </Animated.View>
          </Animated.View>
        )}
        <MapListSwitch
          key={revision}
          list={list}
          onChange={(next) => {
            if (expanded) expand(false);
            setDiscoveryList(next);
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
  dragArea: {
    alignItems: "center",
  },
  dragTarget: {
    width: "100%",
    minHeight: 32,
    alignItems: "center",
    justifyContent: "center",
  },
  dragHandle: {
    width: 36,
    height: 5,
    borderRadius: 3,
    backgroundColor: "#C6C1BC",
  },
  sheetLayer: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
  },
  photo: { width: "100%", height: 130, borderRadius: 12 },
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
