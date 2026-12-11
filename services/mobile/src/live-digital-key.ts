import { useCallback, useRef, useState } from "react";
import { AppState } from "react-native";
import { useFocusEffect } from "expo-router";
import { canUnlock, parseCommand, parseReadiness, requestOnce, mayReplaceKey, type Command, type Readiness } from "./live-access-contract";
import { exclusive, loadReservationDraft, loadUnlockKey, localCustomerAccess, requestHold, requestOwned, saveUnlockKey } from "./live-hold-storage";
import { parseSnapshot, uuid, type Draft } from "./live-hold-contract";
import type { Sample } from "./live-payment";

type KeyState = {
  draft: Draft; reservation: Sample; access: Readiness | null;
  observedAt: number; key: string | null; command: Command | null;
};

async function readKey(id: string): Promise<KeyState> {
  const draft = await loadReservationDraft(id);
  if (!draft || !uuid.test(id)) throw Error("Reservation unavailable");
  const reservationTime = performance.now();
  const value = await requestHold(draft, "recover");
  if (!value || value.id !== id) throw Error("Reservation unavailable");
  const reservation = { value, observedAt: reservationTime };
  const observedAt = performance.now();
  const key = await loadUnlockKey(id);
  try {
    const path = `/v1/customer/reservations/${id}`;
    const access = await requestOwned(draft, path + "/access", parseReadiness);
    const command = key ? await requestOwned(draft, path + "/unlock-requests", parseCommand, { key, missing: true }) : null;
    return { draft, reservation, observedAt, access, key, command };
  } catch {
    return { draft, reservation, observedAt, access: null, key, command: null };
  }
}

export function useLiveDigitalKey(id: string | undefined) {
  const [state, setState] = useState<KeyState | null>(null);
  const [message, setMessage] = useState("");
  const [sending, setSending] = useState(false);
  const running = useRef(false);
  const focused = useRef(false);
  const active = useRef(false);
  const generation = useRef(0);
  const refresh = useCallback(async () => {
    if (!id || !focused.current || !active.current || running.current) return;
    running.current = true;
    const version = generation.current;
    try {
      const next = await exclusive(() => readKey(id));
      if (generation.current === version) setState(next);
    } catch {
      if (generation.current === version) setState(null);
    } finally { running.current = false; }
  }, [id]);
  useFocusEffect(useCallback(() => {
    if (!id) return;
    focused.current = true;
    active.current = AppState.currentState === "active";
    void refresh();
    const timer = setInterval(() => void refresh(), 4000);
    const listener = AppState.addEventListener("change", next => {
      active.current = next === "active";
      if (active.current) void refresh();
      else { generation.current++; setState(null); }
    });
    return () => {
      focused.current = false; generation.current++;
      setState(null); clearInterval(timer); listener.remove();
    };
  }, [id, refresh]));

  async function unlock() {
    if (!id || !localCustomerAccess() || !focused.current || !active.current || running.current) return;
    running.current = true;
    setSending(true); setMessage("");
    const version = generation.current;
    try {
      await exclusive(async () => {
        const latest = await readKey(id);
        const path = `/v1/customer/reservations/${id}/unlock-requests`;
        const owned = await requestOwned(latest.draft, `/public/reservations/${id}`,
          (data) => parseSnapshot(data, latest.draft));
        const mostRecent = latest.command ?? latest.access?.commands[0];
        const allowed = () => (!mostRecent || mayReplaceKey(mostRecent)) && generation.current === version && focused.current && active.current &&
          !!latest.access && !!owned && owned.id === id &&
          canUnlock(process.env.EXPO_PUBLIC_API_BASE_URL ?? "", { ...latest.reservation, value: owned },
            latest.access, latest.observedAt, performance.now());
        const command = await requestOnce(latest.key, latest.command, () => saveUnlockKey(id), allowed,
          async (key) => {
            const result = await requestOwned(latest.draft, path, parseCommand, { key, body: {} });
            if (!result) throw Error("Unlock outcome unavailable");
            return result;
          });
        if (!command) setMessage("Locker access is currently unavailable.");
      });
    } catch {
      setMessage("Unlock outcome could not be verified. Checking the saved request.");
    } finally {
      running.current = false; setSending(false);
      if (generation.current === version) setState(null);
      void refresh();
    }
  }
  return { state, sending, message, unlock };
}
