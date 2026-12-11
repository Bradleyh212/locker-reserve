import { useCallback, useRef, useState } from "react";
import { AppState } from "react-native";
import { useFocusEffect } from "expo-router";
import { canUnlock, parseCommand, parseReadiness, requestOnce, mayReplaceKey, type Command, type Readiness } from "./live-access-contract";
import { exclusive, loadDraft, loadArchivedDraft, loadUnlockKey, liveCheckoutConfigured, requestOwned, saveUnlockKey } from "./live-hold-storage";
import { parseSnapshot, uuid, type Draft } from "./live-hold-contract";
import { presentationFor, readCurrentThenArchived, readKeyParts, rememberPresentation } from "./key-presentation";
import type { Sample } from "./live-payment";

type KeyState = {
  draft: Draft; reservation: Sample; access: Readiness | null;
  observedAt: number; verifiedAt: number; key: string | null; command: Command | null;
};

async function readKey(id: string, publish: (sample: Sample) => void, knownDraft?: Draft): Promise<KeyState> {
  if (!uuid.test(id)) throw Error("Reservation unavailable");
  const path = `/v1/customer/reservations/${id}`;
  async function read(draft: Draft): Promise<KeyState | null> {
    const observedAt = performance.now();
    const { reservation, access: checks } = await readKeyParts(async () => {
      const value = await requestOwned(draft, `/public/reservations/${id}`,
        (data) => parseSnapshot(data, draft), { missing: true });
      if (!value) return null;
      if (value.id !== id) throw Error("Reservation unavailable");
      return { value, observedAt };
    }, async () => {
      try {
        const [access, recovery] = await Promise.all([
          requestOwned(draft, path + "/access", parseReadiness, { missing: true }),
          loadUnlockKey(id).then(async key => ({
            key, command: key ? await requestOwned(draft, path + "/unlock-requests", parseCommand,
              { key, missing: true }) : null,
          })),
        ]);
        return { access, ...recovery };
      } catch {
        return { access: null, key: null, command: null };
      }
    }, publish);
    return reservation && checks ? { draft, reservation, observedAt, verifiedAt: performance.now(), ...checks } : null;
  }
  const next = (knownDraft && await read(knownDraft)) ||
    await readCurrentThenArchived(loadDraft, () => loadArchivedDraft(id), read);
  if (!next) throw Error("Reservation unavailable");
  return next;
}

export function useLiveDigitalKey(id: string | undefined) {
  const [state, setState] = useState<KeyState | null>(null);
  const [presentation, setPresentation] = useState<Sample>();
  const [refreshing, setRefreshing] = useState(true);
  const [message, setMessage] = useState("");
  const [sending, setSending] = useState(false);
  const reading = useRef<number | null>(null);
  const mutating = useRef(false);
  const verifiedDraft = useRef<Draft | undefined>(undefined);
  const focused = useRef(false);
  const active = useRef(false);
  const generation = useRef(0);
  const opened = useRef<number | null>(null);
  const present = useCallback((sample: Sample) => {
    rememberPresentation(sample);
    setPresentation(sample);
  }, []);
  const refresh = useCallback(async () => {
    if (!id || !focused.current || !active.current || mutating.current || reading.current === generation.current) return;
    const version = generation.current;
    reading.current = version;
    try {
      setRefreshing(true);
      const next = await readKey(id, sample => {
        if (generation.current !== version) return;
        present(sample);
        if (__DEV__ && opened.current !== null)
          console.info("My Locker · owned receipt (ms)", Math.round(performance.now() - opened.current));
      }, verifiedDraft.current);
      if (generation.current === version) {
        verifiedDraft.current = next.draft;
        setState(next);
        setMessage(next.access ? "" : "Live access could not be verified.");
        if (__DEV__ && opened.current !== null && next.access)
          console.info("My Locker · access checks (ms)", Math.round(performance.now() - opened.current));
        opened.current = null;
      }
    } catch {
      if (generation.current === version) {
        verifiedDraft.current = undefined;
        setState(null);
        setMessage("Refresh unavailable. Showing the last verified reservation when available.");
      }
    } finally {
      if (reading.current === version) reading.current = null;
      if (generation.current === version) setRefreshing(false);
    }
  }, [id, present]);
  useFocusEffect(useCallback(() => {
    if (!id) return;
    opened.current = performance.now();
    setMessage("");
    focused.current = true;
    active.current = AppState.currentState === "active";
    void refresh();
    const timer = setInterval(() => void refresh(), 4000);
    const listener = AppState.addEventListener("change", next => {
      active.current = next === "active";
      if (active.current) void refresh();
      else { generation.current++; verifiedDraft.current = undefined; setState(null); }
    });
    return () => {
      focused.current = false; generation.current++; verifiedDraft.current = undefined;
      setState(null); clearInterval(timer); listener.remove();
    };
  }, [id, refresh]));

  async function unlock() {
    if (!id || !liveCheckoutConfigured() || !focused.current || !active.current || mutating.current) return;
    mutating.current = true;
    setState(null);
    setSending(true); setMessage("");
    const version = ++generation.current;
    try {
      await exclusive(async () => {
        const latest = await readKey(id, sample => { if (generation.current === version) present(sample); }, verifiedDraft.current);
        const path = `/v1/customer/reservations/${id}/unlock-requests`;
        const mostRecent = latest.command ?? latest.access?.commands[0];
        const allowed = () => (!mostRecent || mayReplaceKey(mostRecent)) && generation.current === version && focused.current && active.current &&
          !!latest.access &&
          canUnlock(process.env.EXPO_PUBLIC_API_BASE_URL ?? "", latest.reservation,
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
      mutating.current = false; setSending(false);
      if (generation.current === version) setState(null);
      if (generation.current === version) void refresh();
    }
  }
  return {
    state: state?.reservation.value.id === id ? state : null,
    presentation: presentation && presentation.value.id === id ? presentation : presentationFor(id),
    refreshing, sending, message, unlock,
  };
}
