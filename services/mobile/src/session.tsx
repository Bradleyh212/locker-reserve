import AsyncStorage from "@react-native-async-storage/async-storage";
import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type PropsWithChildren,
} from "react";
import {
  available,
  firstStart,
  restoreBookings,
  resolveSlot,
  validSlot,
  type Booking,
  type Locker,
  type Mode,
  type Slot,
} from "./model";
import { useLiveAvailability } from "./live-availability";
const key = "lockerreserve.demo.bookings.v1";
function useStore() {
  const [mode, setMode] = useState<Mode>(
    process.env.EXPO_PUBLIC_API_BASE_URL &&
    process.env.EXPO_PUBLIC_TEST_LOCKER_ID
      ? "live"
      : "demo"
  );
  const [discovery, setDiscovery] = useState<{
    list: boolean;
    revision: number;
    target?: { locker: Locker; mode: Mode };
  }>({
    list: false,
    revision: 0,
  });
  const [slot, setSlot] = useState<Slot>(() => ({
    start: firstStart(),
    hours: 2,
  }));
  const liveAvailability = useLiveAvailability(mode, slot);
  const [selected, select] = useState<Locker | null>(null);
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState("");
  const [attempt, retry] = useState(0);
  const saving = useRef(false);
  useEffect(() => {
    let active = true;
    AsyncStorage.getItem(key)
      .then(restoreBookings)
      .then((rows) => {
        if (active) {
          setBookings(rows);
          setReady(true);
          setError("");
        }
      })
      .catch(() => {
        if (active)
          setError(
            "Saved previews could not be loaded. Retry before checking out.",
          );
      });
    return () => {
      active = false;
    };
  }, [attempt]);
  async function confirm() {
    const now = Date.now();
    const requested = resolveSlot(slot, now);
    if (
      mode !== "demo" ||
      !ready ||
      !selected ||
      !validSlot(slot, now) ||
      !!error ||
      saving.current ||
      !available(requested, bookings, now).some((l) => l.id === selected.id)
    )
      throw Error("This locker or reservation window is no longer available.");
    saving.current = true;
    try {
      const booking = {
        ...requested,
        id: "preview-" + Date.now().toString(36),
        locker: selected,
      };
      const next = [booking, ...bookings];
      await AsyncStorage.setItem(key, JSON.stringify(next));
      setBookings(next);
      select(null);
      return booking.id;
    } finally {
      saving.current = false;
    }
  }
  return {
    liveAvailability,
    discovery,
    setDiscoveryList: (list: boolean) =>
      setDiscovery((current) => ({ ...current, list, target: undefined })),
    openDiscovery: (list: boolean, locker?: Locker) =>
      setDiscovery((current) => ({
        list,
        revision: current.revision + 1,
        target: locker ? { locker, mode } : undefined,
      })),
    mode,
    changeMode: (value: Mode) => {
      select(null);
      liveAvailability.refresh();
      if (value === "live") {
        setSlot((current) => current.immediate
          ? { start: firstStart(), hours: current.hours }
          : current);
      }
      setMode(value);
    },
    slot,
    changeSlot: (value: Slot) => {
      select(null);
      liveAvailability.refresh();
      setSlot(mode === "live" && value.immediate
        ? { start: firstStart(), hours: value.hours }
        : value);
    },
    selected,
    select,
    bookings,
    ready,
    error,
    retry: () => retry((n) => n + 1),
    confirm,
  };
}
const Context = createContext<ReturnType<typeof useStore> | null>(null);
export function Provider({ children }: PropsWithChildren) {
  return <Context.Provider value={useStore()}>{children}</Context.Provider>;
}
export function useSession() {
  const value = useContext(Context);
  if (!value) throw Error("Missing session");
  return value;
}
