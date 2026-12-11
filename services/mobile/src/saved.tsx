import AsyncStorage from "@react-native-async-storage/async-storage";
import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type PropsWithChildren,
} from "react";
import { isLocker, type Locker, type Mode } from "./model";

type Saved = { locker: Locker; mode: Mode };
const key = "lockerreserve.mobile.saved.v1";
function useSavedStore() {
  const [items, setItems] = useState<Saved[]>([]);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const writing = useRef(false);
  useEffect(() => {
    let active = true;
    AsyncStorage.getItem(key)
      .then((raw) => {
        const value: unknown = JSON.parse(raw ?? "[]");
        if (
          !Array.isArray(value) ||
          !value.every(
            (v) => v && isLocker(v.locker) && ["demo", "live"].includes(v.mode),
          )
        )
          throw Error();
        if (active) {
          setItems(value);
          setReady(true);
          setError("");
        }
      })
      .catch(() => {
        if (active) setError("Saved lockers could not be loaded.");
      });
    return () => {
      active = false;
    };
  }, [attempt]);
  const has = (locker: Locker, mode: Mode) =>
    items.some((i) => i.mode === mode && i.locker.id === locker.id);
  async function toggle(locker: Locker, mode: Mode) {
    if (!ready || writing.current) return;
    writing.current = true;
    setBusy(true);
    const next = has(locker, mode)
      ? items.filter((i) => i.mode !== mode || i.locker.id !== locker.id)
      : [...items, { locker, mode }];
    try {
      await AsyncStorage.setItem(key, JSON.stringify(next));
      setItems(next);
      setError("");
    } catch {
      setError("Could not save the change. Try again.");
    } finally {
      writing.current = false;
      setBusy(false);
    }
  }
  return {
    items,
    ready,
    busy,
    error,
    has,
    toggle,
    retry: () => setAttempt((n) => n + 1),
  };
}
const Context = createContext<ReturnType<typeof useSavedStore> | null>(null);
export function SavedProvider({ children }: PropsWithChildren) {
  const store = useSavedStore();
  return <Context.Provider value={store}>{children}</Context.Provider>;
}
export function useSaved() {
  const value = useContext(Context);
  if (!value) throw Error("Missing saved lockers provider");
  return value;
}
