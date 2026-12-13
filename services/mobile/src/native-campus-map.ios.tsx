import { availabilityState, availabilityColor, availabilityLabel, lockerDisplayCode, testLockerId, testLockerLocation } from "./model";
import { useEffect, useRef, useState } from "react";
import {
  Alert,
  AppState,
  Linking,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";
import MapView, { type LatLng } from "react-native-maps";
import { useSession } from "./session";
import { fetch as expoFetch } from "expo/fetch";
import { useOwnerSession } from "./owner-session";
import { usePrototypeInvite } from "./prototype-invite";
import { discoverPrivatePoint, privateMapPoint, validPoint } from "./private-map";
import { liveTestLockerConfigured, localCustomerAccess } from "./live-hold-storage";
import * as Location from "expo-location";
import * as SecureStore from "expo-secure-store";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { LocateFixed, GraduationCap, MapPin } from "lucide-react-native";

type Props = {
  active: boolean;
  showDemo: boolean;
  onPlace: (place: string | null) => void;
};

const campusRegion = {
  latitude: 45.4222,
  longitude: -75.6831,
  latitudeDelta: 0.012,
  longitudeDelta: 0.012,
};

const places = [
  {
    name: "Morisset Library",
    coordinate: { latitude: 45.42318, longitude: -75.68419 },
  },
  {
    name: "University Centre",
    coordinate: { latitude: 45.42260, longitude: -75.68378 },
  },
  {
    name: "STEM Complex",
    coordinate: { latitude: 45.42026, longitude: -75.68045 },
  },
];

const storageKey = "lockerreserve.private-test-location.v1";
const debugLocation = __DEV__ && liveTestLockerConfigured();
const localOnly = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };

async function privateLocation() {
  const legacy = await AsyncStorage.getItem(storageKey);
  const saved = await SecureStore.getItemAsync(storageKey, localOnly);
  if (legacy !== null) {
    if (saved === null) {
      await SecureStore.setItemAsync(storageKey, legacy, localOnly);
    }
    await AsyncStorage.removeItem(storageKey);
  }
  return saved ?? legacy;
}

function LockerPin({ color }: { color: string }) {
  return <View style={{ width: 48, height: 48, borderRadius: 24,
    borderWidth: 3, borderColor: "white", backgroundColor: color,
    alignItems: "center", justifyContent: "center" }}>
    <MapPin size={26} color="white" />
  </View>;
}

const mapCenterKey = "lockerreserve.last-map-center.v1";
const centerMaxAge = 30 * 60 * 1000;

function movedEnough(a: LatLng, b: LatLng) {
  const dy = (a.latitude - b.latitude) * 111320;
  const dx = (a.longitude - b.longitude) * 111320 *
    Math.cos(b.latitude * Math.PI / 180);
  return Math.hypot(dx, dy) >= 35;
}

function readCachedCenter(raw: string | null): LatLng | null {
  try {
    if (!raw) return null;
    const value = JSON.parse(raw);
    const age = Date.now() - value.timestamp;
    return Number.isFinite(age) && age >= 0 && age <= centerMaxAge &&
      validPoint(value.point) ? value.point : null;
  } catch { return null; }
}

export function NativeCampusMap({
  active, showDemo, onPlace,
}: Props) {
  const insets = useSafeAreaInsets();
  const { mode, changeMode, liveAvailability } = useSession();
  const physicalLocker = liveAvailability.rows.find((locker) => locker.id === testLockerId);
  const { token } = useOwnerSession();
  const invite = usePrototypeInvite();
  const physicalState = availabilityState(testLockerId, liveAvailability.rows, liveAvailability.known, liveAvailability.owned);
  const physicalName = physicalLocker ? lockerDisplayCode(physicalLocker) : "Private prototype locker";
  const map = useRef<MapView>(null);
  const lastFix = useRef<LatLng | null>(null);
  const lastCentered = useRef<LatLng | null>(null);
  const lastCacheWrite = useRef(0);
  const cameraSettle = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [initialMapRegion, setInitialMapRegion] = useState<typeof campusRegion | null>(null);

  const [granted, setGranted] = useState<boolean | null>(null);
  const [following, setFollowing] = useState(true);
  const [foreground, setForeground] = useState(
    AppState.currentState !== "background" &&
    AppState.currentState !== "inactive"
  );
  const [localHome, setHome] = useState<LatLng | null>(null);
  const discoveryKey = active && foreground && mode === "live" && physicalLocker
    ? liveAvailability.discoveryKey : null;
  const [discovery, setDiscovery] = useState<{ key: string; point: LatLng } | null>(null);
  if (discovery && discovery.key !== discoveryKey) setDiscovery(null);

  // Refresh alongside each new availability row without delaying List or recovery.
  useEffect(() => {
    if (!discoveryKey || !physicalLocker) return;
    const controller = new AbortController();
    const timeout = setTimeout(() => {
      controller.abort();
      setDiscovery(null);
    }, 7500);
    void discoverPrivatePoint(process.env.EXPO_PUBLIC_API_BASE_URL ?? "",
      controller.signal, expoFetch, invite, token).catch(() => null).then(point => {
      clearTimeout(timeout);
      if (!controller.signal.aborted)
        setDiscovery(point ? { key: discoveryKey, point } : null);
    });
    return () => { clearTimeout(timeout); controller.abort(); };
  }, [discoveryKey, physicalLocker, invite, token]);

  const canEditLocation = debugLocation && !!physicalLocker && (localCustomerAccess() || !!discoveryKey);
  const home = privateMapPoint(!!discoveryKey, physicalLocker?.id,
    discovery?.key === discoveryKey ? discovery.point : null, canEditLocation, localHome);
  const showPrototype = !!home;
  const [mapReady, setMapReady] = useState(false);
  const [moving, setMoving] = useState(false);
  const [cameraRevision, setCameraRevision] = useState(0);
  const [projection, setProjection] = useState<{
    revision: number;
    home: LatLng | null;
    showDemo: boolean;
    pins: { name: string; x: number; y: number; physical: boolean }[];
  } | null>(null);

  useEffect(() => {
    const currentMap = map.current;
    if (!active || !mapReady || moving || !currentMap) return;
    let alive = true;
    const points = [
      ...(showDemo ? places.map(p => ({ ...p, physical: false })) : []),
      ...(home ? [{
        name: testLockerLocation, coordinate: home, physical: true,
      }] : []),
    ];
    let retry: ReturnType<typeof setTimeout> | undefined;
    async function project(attempt: number) {
      if (!alive || !currentMap) return;
      const pins = await Promise.all(points.map(async p => {
        try {
          const { x, y } = await currentMap.pointForCoordinate(p.coordinate);
          if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
          return { name: p.name, x, y, physical: p.physical };
        } catch { return null; }
      }));
      if (!alive) return;
      setProjection({ revision: cameraRevision, home, showDemo,
        pins: pins.filter(p => p !== null) });
      if (pins.some(p => p === null) && attempt < 3)
        retry = setTimeout(() => void project(attempt + 1), 160);
    }
    void project(0);
    return () => { alive = false; if (retry !== undefined) clearTimeout(retry); };
  }, [active, mapReady, moving, cameraRevision, home, showDemo]);

  const visiblePins = active && mapReady && !moving &&
    projection?.revision === cameraRevision && projection.home === home &&
    projection.showDemo === showDemo ? projection.pins : [];
  const [homeReady, setHomeReady] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let alive = true;
    let checking = false;

    async function refreshPermission() {
      if (!active || checking) return;
      checking = true;

      try {
        let permission =
          await Location.getForegroundPermissionsAsync();

        if (
          permission.status === "undetermined" &&
          permission.canAskAgain &&
          alive
        ) {
          permission =
            await Location.requestForegroundPermissionsAsync();
        }

        if (alive) setGranted(permission.granted);
      } catch {
        if (alive) setGranted(false);
      } finally {
        checking = false;
      }
    }

    const listener = AppState.addEventListener("change", (state) => {
      setForeground(state === "active");
      if (state === "active") void refreshPermission();
    });

    if (AppState.currentState !== "background") {
      void refreshPermission();
    }

    return () => {
      alive = false;
      listener.remove();
    };
  }, [active]);

  useEffect(() => {
    let alive = true;

    if (!debugLocation) {
      // Remove legacy plaintext without reading a debug coordinate in Release.
      void AsyncStorage.removeItem(storageKey).catch(() => {});
      return;
    }
    privateLocation()
      .then((raw) => {
        const point: unknown = raw ? JSON.parse(raw) : null;

        if (alive) {
          if (validPoint(point)) setHome(point);
          setHomeReady(true);
        }
      })
      .catch(() => {
        if (alive) {
          Alert.alert("Could not read the private test location.");
        }
      });

    return () => { alive = false; };
  }, []);

  useEffect(() => {
    if (!active || !foreground || granted !== true || initialMapRegion) return;
    let alive = true;
    let chosen = false;
    function choose(point: LatLng | null) {
      if (!alive || chosen) return;
      chosen = true;
      if (point) {
        const center = { latitude: point.latitude, longitude: point.longitude };
        lastFix.current = center;
        lastCentered.current = center;
        setInitialMapRegion({ ...campusRegion, ...center });
      } else setInitialMapRegion(campusRegion);
    }
    let pending = 2;
    function offer(point: LatLng | null) {
      if (!alive || chosen) return;
      if (point) choose(point);
      else if (--pending === 0) choose(null);
    }
    const timer = setTimeout(() => choose(null), 1500);
    void Location.getLastKnownPositionAsync({
      maxAge: centerMaxAge, requiredAccuracy: 2000,
    }).then(position => offer(validPoint(position?.coords) ? position.coords : null),
      () => offer(null));
    void SecureStore.getItemAsync(mapCenterKey).then(raw => offer(readCachedCenter(raw)),
      () => offer(null));
    return () => { alive = false; clearTimeout(timer); };
  }, [active, foreground, granted, initialMapRegion]);

  useEffect(() => {
    if (granted !== false) return;
    void SecureStore.deleteItemAsync(mapCenterKey).catch(() => {});
    const timer = setTimeout(() => setInitialMapRegion(previous => previous ?? campusRegion), 0);
    return () => clearTimeout(timer);
  }, [granted]);

  useEffect(() => () => {
    if (cameraSettle.current !== null) clearTimeout(cameraSettle.current);
  }, []);

  function scheduleProjection(delay: number) {
    if (cameraSettle.current !== null) clearTimeout(cameraSettle.current);
    cameraSettle.current = setTimeout(() => {
      cameraSettle.current = null;
      setMoving(false);
      setCameraRevision(n => n + 1);
    }, delay);
  }

  function recenter() {
    if (granted === false) {
      Alert.alert(
        "Location access",
        "Enable location access in iPhone Settings.",
        [
          { text: "Cancel", style: "cancel" },
          {
            text: "Open Settings",
            onPress: () => {
              void Linking.openSettings().catch(() => {
                Alert.alert("Open Settings manually.");
              });
            },
          },
        ]
      );
      return;
    }

    onPlace(null);
    setFollowing(true);

    lastCentered.current = lastFix.current;
    if (lastFix.current) {
      map.current?.animateCamera(
        { center: lastFix.current },
        { duration: 350 }
      );
    }
  }

  function selectHome() {
    if (!showPrototype) {
      Alert.alert("Private test locker", "Backend connection pending.");
      return;
    }
    setFollowing(false);
    if (mode !== "live") changeMode("live");
    onPlace(testLockerLocation);
  }

  function showCampus() {
    lastCentered.current = null;
    changeMode("demo");
    setFollowing(false);
    onPlace(null);
    map.current?.animateToRegion(campusRegion, 350);
  }

  async function saveHome() {
    if (!canEditLocation || !granted || saving) return;
    setSaving(true);

    try {
      const position = await Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.High,
      });

      if (AppState.currentState !== "active") return;

      if (
        position.coords.accuracy === null ||
        position.coords.accuracy > 50
      ) {
        Alert.alert(
          "Location accuracy too low",
          "Try again with precise location enabled."
        );
        return;
      }

      const point = {
        latitude: position.coords.latitude,
        longitude: position.coords.longitude,
      };

      if (!validPoint(point)) throw Error("Invalid location");

      await SecureStore.setItemAsync(storageKey, JSON.stringify(point), localOnly);

      setHome(point);
      Alert.alert("Private test locker location saved");
    } catch {
      Alert.alert("Could not save the test locker location.");
    } finally {
      setSaving(false);
    }
  }

  function registerHome() {
    Alert.alert(
      "Set private test locker?",
      "Save your current position as the physical prototype location. This does not activate hardware.",
      [
        { text: "Cancel", style: "cancel" },
        ...(localHome ? [{
          text: "Remove location",
          style: "destructive" as const,
          onPress: () => void removeHome(),
        }] : []),
        {
          text: "Save location",
          onPress: () => void saveHome(),
        },
      ]
    );
  }

  async function removeHome() {
    try {
      await SecureStore.deleteItemAsync(storageKey, localOnly);
      await AsyncStorage.removeItem(storageKey);
      setHome(null);
    } catch {
      Alert.alert("Could not remove the test location.");
    }
  }

  const tracking = active && foreground && granted === true;

  useEffect(() => {
    if (!tracking || !following || !mapReady) return;
    const frame = requestAnimationFrame(() => {
      const point = lastFix.current;
      if (point && map.current &&
          (!lastCentered.current || movedEnough(point, lastCentered.current))) {
        map.current.setCamera({ center: point });
        lastCentered.current = point;
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [tracking, following, mapReady]);

  const startRegion = initialMapRegion;
  if (!startRegion) return (
    <View style={[StyleSheet.absoluteFill, { backgroundColor: "#F7F5F2",
      alignItems: "center", justifyContent: "center" }]}>
      <Text style={{ color: "#665F5A" }}>Finding your location…</Text>
    </View>
  );

  return (
    <View style={StyleSheet.absoluteFill}>
      <MapView
        ref={map}
        style={StyleSheet.absoluteFill}
        initialRegion={startRegion}
        onMapReady={() => {
          setMapReady(true);
          setCameraRevision(n => n + 1);
        }}
        onLayout={() => setCameraRevision(n => n + 1)}
        onRegionChange={() => {
          setMoving(true);
          scheduleProjection(250);
        }}
        onRegionChangeComplete={() => scheduleProjection(100)}
        showsUserLocation={tracking}
        followsUserLocation={false}
        showsMyLocationButton={false}
        showsCompass={false}
        userLocationCalloutEnabled={false}
        rotateEnabled={false}
        pitchEnabled={false}
        onPanDrag={() => setFollowing(false)}
        onTouchMove={(event) => {
          if (event.nativeEvent.touches.length > 1) {
            setFollowing(false);
          }
        }}
        onPress={() => onPlace(null)}
        onUserLocationChange={(event) => {
          const point = event.nativeEvent.coordinate;

          if (tracking && validPoint(point)) {
            lastFix.current = {
              latitude: point.latitude,
              longitude: point.longitude,
            };

            const received = Date.now();
            if (received - lastCacheWrite.current >= 30000) {
              lastCacheWrite.current = received;
              const center = {
                latitude: Math.round(point.latitude * 10000) / 10000,
                longitude: Math.round(point.longitude * 10000) / 10000,
              };
              void SecureStore.setItemAsync(mapCenterKey,
                JSON.stringify({ point: center, timestamp: received }), localOnly).catch(() => {});
            }
            if (following && mapReady && map.current &&
                (!lastCentered.current || movedEnough(lastFix.current, lastCentered.current))) {
              map.current.setCamera({ center: lastFix.current });
              lastCentered.current = lastFix.current;
            }
          }
        }}
        legalLabelInsets={{
          top: 0,
          left: 8,
          right: 8,
          bottom: insets.bottom + 90,
        }}
      >

      </MapView>

      <View pointerEvents="box-none" style={[StyleSheet.absoluteFill, { overflow: "hidden" }]}>
        {visiblePins.filter(pin => !pin.physical || showPrototype).map(pin => (
          <Pressable
            key={pin.physical ? "physical" : pin.name}
            accessibilityRole="button"
            accessibilityLabel={pin.physical ? "Select " + physicalName + ", " + availabilityLabel[physicalState] : "Select " + pin.name}
            onPress={pin.physical ? selectHome : () => onPlace(pin.name)}
            style={{ position: "absolute", left: pin.x - 24, top: pin.y - 24,
              width: 48, height: 48 }}
          >
            <LockerPin color={pin.physical ? availabilityColor[physicalState] : "#8F001A"} />
          </Pressable>
        ))}
      </View>

      {active && (
        <View
          collapsable={false}
          accessible={false}
          importantForAccessibility="no-hide-descendants"
          style={{
            position: "absolute",
            left: 0,
            top: 0,
            bottom: 0,
            width: 48,
          }}
        />
      )}

      <View style={[
        styles.controls,
        { top: insets.top + 8 },
      ]}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="My location"
          onPress={recenter}
          style={styles.button}
        >
          <LocateFixed
            size={22}
            color={following && tracking ? "#3478F6" : "#302B2C"}
          />
        </Pressable>

        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Go to campus"
          onPress={showCampus}
          style={styles.button}
        >
          <GraduationCap size={22} color="#8F001A" />
        </Pressable>

        {canEditLocation && homeReady && granted && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Set private test locker location"
            onPress={registerHome}
            disabled={saving}
            style={[styles.button, saving && { opacity: 0.5 }]}
          >
            <MapPin size={22} color={availabilityColor[physicalState]} />
          </Pressable>
        )}
      </View>

      {showDemo && (
        <View
          pointerEvents="none"
          style={[styles.demo, { top: insets.top + 62 }]}
        >
          <Text style={styles.demoText}>Demo campus lockers</Text>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  controls: {
    position: "absolute",
    right: 20,
    gap: 10,
  },
  button: {
    width: 46,
    height: 46,
    borderRadius: 23,
    backgroundColor: "#FFFEFD",
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: "#DCD5CF",
    alignItems: "center",
    justifyContent: "center",
    shadowColor: "#000",
    shadowOpacity: 0.10,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 2 },
  },
  demo: {
    position: "absolute",
    left: 20,
    paddingVertical: 6,
    paddingHorizontal: 10,
    borderRadius: 12,
    backgroundColor: "#FFFEFD",
  },
  demoText: {
    fontSize: 11,
    fontWeight: "600",
    color: "#8F001A",
  },
});
