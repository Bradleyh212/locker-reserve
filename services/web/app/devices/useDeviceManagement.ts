import { useCallback, useEffect, useRef, useState } from "react";
import { apiUrl, authFetch } from "../lib/auth";
import { type Device } from "./device-model";
import type { Feedback } from "./DeviceDrawer";
import type { ClockSample } from "./Cooldown";

export function useDeviceManagement(onInventory?: () => void) {
  const [devices, setDevices] = useState<Device[] | null>(null);
  const [connectionError, setConnectionError] = useState("");
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [clock, setClock] = useState<ClockSample | null>(null);
  const [busy, setBusy] = useState(false);
  const [reconnecting, setReconnecting] = useState(false);
  const [live, setLive] = useState(false);
  const snapshotFailed = useRef(false);
  const expiry = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const onSettled = useRef<(() => void) | undefined>(undefined);
  const pending = useRef(false);
  const request = useRef<AbortController | null>(null);
  const mounted = useRef(false);
  const refresh = useCallback(async (force = false) => {
    if (!mounted.current || (request.current && !force)) return;
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    const started = performance.now();
    const timeout = setTimeout(() => controller.abort("timeout"), 6000);
    try {
      const r = await authFetch(apiUrl("/v1/admin/devices"), {
        signal: controller.signal,
        cache: "no-store",
      });
      if (!r.ok) throw new Error("Unable to load devices");
      const received = performance.now();
      const server = Date.parse(r.headers.get("Date") ?? "");
      const data: Device[] = await r.json();
      if (request.current !== controller || controller.signal.aborted) return;
      clearTimeout(expiry.current);
      // Age the last successful snapshot even when the browser loses its connection.
      // Starting the age at request time conservatively includes network transit.
      const publish = () => {
        let next = Infinity;
        const elapsed = performance.now() - started;
        setDevices(data.map(d => {
          const { snapshotAtMs, freshnessMs } = d;
          if (snapshotAtMs === undefined || freshnessMs === undefined) return d;
          const fresh = (stamp: string | null, wasFresh: boolean) => {
            if (!stamp || !wasFresh) return false;
            const remaining = Date.parse(stamp) + freshnessMs - snapshotAtMs - elapsed;
            if (remaining > 0) next = Math.min(next, remaining);
            return remaining > 0;
          };
          const online = fresh(d.lastSeen, d.online);
          const doorFresh = fresh(d.doorObservedAt ?? d.lastSeen, !!d.doorFresh);
          const outputFresh = fresh(d.outputObservedAt ?? d.lastSeen, d.outputFresh ?? d.online);
          if (outputFresh === (d.outputFresh ?? d.online) && online === d.online && doorFresh === d.doorFresh) return d;
          return { ...d, online, doorFresh, outputFresh, unlock: { ...d.unlock, allowed: false,
            blockedReason: !online ? "Heartbeat expired" : !doorFresh ? "Door observation expired" : "Output observation expired" } };
        }));
        if (Number.isFinite(next)) expiry.current = setTimeout(publish, Math.ceil(next));
      };
      publish();
      snapshotFailed.current = false;
      setClock({
        server: Number.isFinite(server) ? server : Date.now(),
        received,
      });
      setConnectionError("");
    } catch (e) {
      if (mounted.current && request.current === controller) {
        snapshotFailed.current = true;
        setConnectionError(
          e instanceof Error ? e.message : "Device update unavailable",
        );
      }
    } finally {
      clearTimeout(timeout);
      if (request.current === controller) {
        request.current = null;
        onSettled.current?.();
      }
    }
  }, []);
  useEffect(() => {
    mounted.current = true;
    const initial = setTimeout(() => void refresh(), 0);
    let connected = false;
    let dirtyDevices = false;
    let dirtyInventory = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const flush = () => {
      timer = undefined;
      if (dirtyInventory) { dirtyInventory = false; onInventory?.(); }
      if (dirtyDevices && !request.current) { dirtyDevices = false; void refresh(); }
    };
    const schedule = (devices: boolean, inventory: boolean) => {
      dirtyDevices ||= devices;
      dirtyInventory ||= inventory;
      timer ??= setTimeout(flush, 0);
    };
    onSettled.current = () => { if (dirtyDevices) schedule(true, false); };
    let source: EventSource | null = null;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const connect = () => {
      if (typeof EventSource === "undefined" || !mounted.current) return;
      const stream = new EventSource(apiUrl("/v1/admin/events"), { withCredentials: true });
      source = stream;
      stream.onmessage = event => {
        connected = true;
        setReconnecting(false);
        setLive(true);
        if (event.data === "snapshot" || event.data === "inventory") schedule(true, true);
        else if (event.data === "devices") schedule(true, false);
      };
      stream.onerror = () => {
        connected = false;
        setLive(false);
        setReconnecting(stream.readyState === EventSource.CONNECTING);
        if (stream.readyState === EventSource.CLOSED && mounted.current)
          retry = setTimeout(connect, 30000);
      };
    };
    connect();
    let ticks = 0;
    const t = setInterval(() => {
      ticks++;
      if (!connected || snapshotFailed.current || ticks % 10 === 0) schedule(true, ticks % 10 === 0);
    }, 3000);
    return () => {
      mounted.current = false;
      onSettled.current = undefined;
      clearTimeout(expiry.current);
      clearTimeout(retry);
      source?.close();
      clearTimeout(initial);
      clearTimeout(timer);
      clearInterval(t);
      request.current?.abort();
    };
  }, [refresh, onInventory]);

  async function pulse(d: Device, form: HTMLFormElement) {
    if (
      pending.current ||
      !d.online ||
      !d.unlock.allowed ||
      connectionError ||
      !form.reportValidity()
    )
      return;
    const fields = new FormData(form);
    const pulseMs = Math.round(Number(fields.get("seconds")) * 1000);
    const reason = String(
      fields.get(fields.get("reason") === "Other" ? "otherReason" : "reason") ??
        "",
    ).trim();
    let issue = "";
    if (
      !Number.isInteger(pulseMs) ||
      pulseMs <= 0 ||
      pulseMs > Math.min(5000, d.unlock.maxPulseMs)
    )
      issue = "Invalid pulse duration";
    else if (reason.length < 3 || reason.length > 200)
      issue = "Enter an audit reason between 3 and 200 characters.";
    else if (fields.get("confirmed") !== "on")
      issue = "Confirm that the mechanism is clear before sending.";
    if (issue) {
      setFeedback({ id: d.id, error: true, text: issue });
      return;
    }
    pending.current = true;
    setBusy(true);
    setFeedback(null);
    let rejection = "";
    try {
      const r = await authFetch(
        apiUrl(
          "/v1/admin/devices/" + encodeURIComponent(d.id) + "/unlock-requests",
        ),
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ pulseMs, reason }),
        },
      );
      const b = await r.json();
      if (!r.ok) {
        if (r.status < 500) rejection = String(b.message ?? "Request rejected");
        throw new Error("Request unsuccessful");
      }
      if (mounted.current)
        setFeedback({
          id: d.id,
          error: false,
          text: "Pulse requested. Check recent activity for the device result.",
        });
    } catch {
      if (mounted.current)
        setFeedback({
          id: d.id,
          error: true,
          text:
            rejection ||
            "Request outcome unknown. Check recent activity before trying again.",
        });
    } finally {
      const confirm = form.elements.namedItem(
        "confirmed",
      ) as HTMLInputElement | null;
      if (confirm) confirm.checked = false;
      await refresh(true);
      pending.current = false;
      if (mounted.current) setBusy(false);
    }
  }

  return { devices, live, reconnecting, clock, connectionError, busy, feedback, pulse, refresh };
}
