import { useCallback, useEffect, useRef, useState } from "react";
import { AppState } from "react-native";
import { useFocusEffect } from "expo-router";
import { canUnlock, parseCommand, parseReadiness, requestOnce, currentCommand, readUnlockChecks, nextAccessPoll, type Command, type Readiness } from "./live-access-contract";
import { exclusive, loadDraft, loadArchivedDraft, loadUnlockKey, liveCheckoutConfigured, requestOwned, saveUnlockKey } from "./live-hold-storage";
import { parseSnapshot, uuid, type Draft } from "./live-hold-contract";
import { presentationFor, readCurrentThenArchived, readKeyParts, rememberPresentation } from "./key-presentation";
import { ownerAccessToken, useOwnerSession } from "./owner-session";
import type { ReviewGate } from "./shortcut-review";
import type { Sample } from "./live-payment";

type KeyState = {
  draft: Draft; reservation: Sample; access: Readiness | null;
  observedAt: number; verifiedAt: number; accessReceivedAt: number; ownerToken?: string; key: string | null; command: Command | null;
};

async function readKey(id: string, publish: (sample: Sample) => void, knownDraft?: Draft): Promise<KeyState> {
  if (!uuid.test(id)) throw Error("Reservation unavailable");
  const path = `/v1/customer/reservations/${id}`;
  async function read(draft: Draft): Promise<KeyState | null> {
    const observedAt = performance.now();
    const ownerToken = ownerAccessToken();
    const { reservation, access: checks } = await readKeyParts(async () => {
      const value = await requestOwned(draft, `/public/reservations/${id}`,
        (data) => parseSnapshot(data, draft), { missing: true });
      if (!value) return null;
      if (value.id !== id) throw Error("Reservation unavailable");
      return { value, observedAt };
    }, async () => {
      try {
        return await readUnlockChecks(
          () => requestOwned(draft, path + "/access", parseReadiness, { missing: true }),
          () => loadUnlockKey(id),
          key => requestOwned(draft, path + "/unlock-requests", parseCommand, { key, missing: true }),
        );
      } catch {
        return { access: null, accessReceivedAt: performance.now(), key: null, command: null };
      }
    }, publish);
    return reservation && checks ? { draft, reservation, observedAt, verifiedAt: performance.now(), ownerToken, ...checks } : null;
  }
  const next = (knownDraft && await read(knownDraft)) ||
    await readCurrentThenArchived(loadDraft, () => loadArchivedDraft(id), read);
  if (!next) throw Error("Reservation unavailable");
  return next;
}

export function useLiveDigitalKey(id: string | undefined) {
  const [state, setState] = useState<KeyState | null>(null);
  const [presentation, setPresentation] = useState<Sample>();
  const { token } = useOwnerSession();
  const current = useRef<KeyState | null>(null);
  const publish = useCallback((value: KeyState | null) => {
    current.current = value;
    setState(value);
  }, []);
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
      const next = await readKey(id, sample => {
        if (generation.current !== version) return;
        present(sample);
        if (__DEV__ && opened.current !== null)
          console.info("My Locker · owned receipt (ms)", Math.round(performance.now() - opened.current));
      }, verifiedDraft.current);
      if (generation.current === version && token === next.ownerToken) {
        verifiedDraft.current = next.draft;
        publish(next);
        setMessage(!next.access ? "Cannot verify access or unlock status. Checking again…"
          : next.key && !next.command && !currentCommand(next)
            ? "Previous request unconfirmed. No automatic retry." : "");
        if (__DEV__ && opened.current !== null && next.access)
          console.info("My Locker · access checks (ms)", Math.round(performance.now() - opened.current));
        opened.current = null;
      }
    } catch {
      if (generation.current === version) {
        verifiedDraft.current = undefined;
        publish(null);
        setMessage("Cannot verify reservation or unlock status. Checking again…");
      }
    } finally {
      if (reading.current === version) reading.current = null;
    }
  }, [id, present, publish, token]);
  useFocusEffect(useCallback(() => {
    if (!id) return;
    opened.current = performance.now();
    setMessage("");
    focused.current = true;
    active.current = AppState.currentState === "active";
    void refresh();
    const timer = setInterval(() => void refresh(), 3500);
    const listener = AppState.addEventListener("change", next => {
      active.current = next === "active";
      if (active.current) void refresh();
      else { generation.current++; verifiedDraft.current = undefined; publish(null); }
    });
    return () => {
      focused.current = false; generation.current++; verifiedDraft.current = undefined;
      publish(null); clearInterval(timer); listener.remove();
    };
  }, [id, publish, refresh]));

  useEffect(() => {
    // A resume or focus event during a POST could not refresh at the time.
    // Recheck the currently focused reservation once the write settles.
    if (!sending) void refresh();
  }, [sending, refresh]);

  useEffect(() => {
    const access = state?.access;
    if (!state) return;
    const command = currentCommand(state);
    const delay = nextAccessPoll(access, command, state.accessReceivedAt, performance.now());
    if (delay === undefined) return;
    const timer = setTimeout(() => void refresh(), delay);
    return () => clearTimeout(timer);
  }, [state, refresh]);

  async function unlock(gestureAt = performance.now(), review?: ReviewGate) {
    const gestureUnixMs = Date.now() - (performance.now() - gestureAt);
    const latest = current.current;
    if (!id || !latest || latest.reservation.value.id !== id || !liveCheckoutConfigured() ||
        !focused.current || !active.current || mutating.current) return;
    const allowed = () => focused.current && active.current && (!review || review.valid()) &&
      latest.ownerToken === ownerAccessToken() && !!latest.access &&
      canUnlock(process.env.EXPO_PUBLIC_API_BASE_URL ?? "", latest.reservation,
        latest.access, latest.observedAt, performance.now(), latest.command);
    if (!allowed()) {
      setMessage("Access changed. Wait for the locker status to refresh.");
      void refresh();
      return;
    }
    mutating.current = true;
    publish(null);
    setSending(true);
    let posted = false;
    setMessage("");
    const version = ++generation.current;
    try {
      await exclusive(async () => {
        const path = `/v1/customer/reservations/${id}/unlock-requests`;
        // Keep the pre-POST durable UUID and the latest server proof. The POST
        // performs the authoritative check again under the device lock.
        const command = await requestOnce(latest.key, latest.command, () => saveUnlockKey(id),
          () => generation.current === version && allowed(), async (key) => {
            const postingAt = performance.now();
            review?.markDispatched(key);
            posted = true;
            const result = await requestOwned(latest.draft, path, parseCommand, { key, body: {} });
            if (!result) throw Error("Unlock outcome unavailable");
            if (process.env.EXPO_PUBLIC_UNLOCK_TIMING === "1")
              console.info("LockerReserve unlock timing", { commandId: result.commandId,
                gestureAt, postingAt, responseAt: performance.now(),
                gestureUnixMs });
            if (generation.current === version) publish({ ...latest, key, access: null, command: result });
            return result;
          });
        if (!command && generation.current === version) setMessage("Locker access changed before the request was sent.");
      });
    } catch {
      if (generation.current === version) {
        publish(null);
        setMessage(posted ? "Unlock unconfirmed. Checking the saved request…"
          : "Request not sent. Rechecking access…");
      }
    } finally {
      mutating.current = false;
      setSending(false);
    }
  }
  return {
    state: state?.reservation.value.id === id && state?.ownerToken === token ? state : null,
    presentation: presentation && presentation.value.id === id ? presentation : presentationFor(id),
    sending, message, unlock,
  };
}
