import { useSyncExternalStore } from "react";
import { Platform } from "react-native";
import { stagingCheckout } from "./live-hold-contract";

let invite = "";
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};

export function canEnterPrototypeInvite() {
  return stagingCheckout(process.env.EXPO_PUBLIC_API_BASE_URL ?? "", Platform.OS);
}

export function prototypeInvite() {
  return canEnterPrototypeInvite() ? invite : "";
}

export function usePrototypeInvite() {
  return useSyncExternalStore(subscribe, prototypeInvite);
}

export function setPrototypeInvite(value: string) {
  if (!canEnterPrototypeInvite() || (value && !/^[A-Za-z0-9_-]{43}$/.test(value))) return false;
  invite = value;
  listeners.forEach(listener => listener());
  return true;
}
