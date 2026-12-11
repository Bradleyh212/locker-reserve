import { ShieldCheck, CheckCircle } from "lucide-react";
import { StateIcon, updateTone } from "./StateIcon";
import { useEffect, useRef, useState } from "react";
import { apiUrl, authFetch } from "../lib/auth";
import { formatDateTime } from "../lib/ui";
import styles from "./devices.module.css";

type Release = { id: string; version: string };
type Update = {
  id: string;
  issuedAt: string;
  deliveredAt: string | null;
  expiresAt: string;
  progress: string | null;
  result: string | null;
  resultReason: string | null;
  completedAt?: string | null;
  release: { version: string };
};
export type Snapshot = {
  installed: string;
  capable: boolean;
  eligible: boolean;
  transport: string;
  open: boolean;
  effectiveOpen?: boolean;
  latestCompatible?: string | null;
  control: boolean;
  transition: {
    operation: string;
    status: string;
    finishedAt?: string | null;
  } | null;
  releases: Release[];
  history: Update[];
  outputEvents?: { id: string; at: number; state: string; applied?: boolean }[];
};

export function stage(u: Update) {
  if (u.result) return [u.result, u.resultReason].filter(Boolean).join(" · ");
  if (u.progress) return u.progress;
  if (u.deliveredAt) return "Manifest delivered · awaiting device result";
  return Date.parse(u.expiresAt) <= Date.now()
    ? "Expired before delivery"
    : "Approved · awaiting device";
}

export function buildInfo(version?: string | null) {
  const match = version?.match(/^ota-(?:dashboard-)?(\d+)-([a-f0-9]+)$/i);
  return {
    label: match ? match[1] : version || "Unknown",
    revision: match?.[2],
  };
}

export function useFirmware(
  id: string | undefined,
  revision: object | undefined,
) {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [retry, setRetry] = useState(0);
  const dirty = useRef(true);
  useEffect(() => {
    dirty.current = true;
  }, [revision]);
  useEffect(() => {
    // Door revisions can arrive faster than the management GET. Finish the
    // current read and reconcile once, retaining demand during a slow request.
    let active = true;
    let pending = false;
    dirty.current = true;
    const controller = new AbortController();
    const refresh = async () => {
      if (pending || !dirty.current) return;
      pending = true;
      dirty.current = false;
      try {
        const r = await authFetch(
          apiUrl(
            "/v1/admin/devices/" +
              encodeURIComponent(id!) +
              "/firmware-management",
          ),
          {
            cache: "no-store",
            signal: AbortSignal.any([
              controller.signal,
              AbortSignal.timeout(6000),
            ]),
          },
        );
        if (!r.ok) throw Error();
        const data: Snapshot = await r.json();
        if (active) setSnapshot(data);
      } catch {
        if (active) setSnapshot(null);
      } finally {
        pending = false;
      }
    };
    if (!id) return;
    void refresh();
    const timer = setInterval(() => void refresh(), 1000);
    const fallback = setInterval(() => {
      dirty.current = true;
      void refresh();
    }, 5000);
    return () => {
      active = false;
      clearInterval(timer);
      clearInterval(fallback);
      controller.abort();
    };
  }, [id, retry]);
  return { snapshot, refresh: () => setRetry((x) => x + 1) };
}

export default function FirmwarePanel({
  id,
  snapshot,
  refresh,
  disconnected,
}: {
  id: string;
  snapshot: Snapshot | null;
  refresh: () => void;
  disconnected: boolean;
}) {
  const [selected, setSelected] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const transitioning =
    snapshot?.transition &&
    ["QUEUED", "APPLYING"].includes(snapshot.transition.status);
  const effectiveOpen = snapshot?.effectiveOpen ?? snapshot?.open;
  const disabled =
    busy || disconnected || !!transitioning || reason.trim().length < 10;
  async function request(operation: "open" | "close" | "install") {
    if (disabled || !snapshot) return;
    setBusy(true);
    setMessage("");
    try {
      const install = operation === "install";
      const response = await authFetch(
        apiUrl(
          "/v1/admin/devices/" +
            encodeURIComponent(id) +
            (install ? "/firmware-updates" : "/firmware-window"),
        ),
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(
            install ? { releaseId: selected, reason } : { operation, reason },
          ),
        },
      );
      if (!response.ok)
        throw Error((await response.json()).message || "Request rejected");
      setMessage(
        install
          ? "Installation approved. Waiting for the device."
          : "Window change requested. Waiting for the controller.",
      );
      setReason("");
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Request failed");
    } finally {
      setBusy(false);
      refresh();
    }
  }
  if (!snapshot)
    return (
      <section aria-label="Firmware management">
        <p>
          Firmware status unavailable.{" "}
          <button onClick={refresh}>Refresh</button>
        </p>
      </section>
    );
  const newer = snapshot.releases.length > 0;
  const latest = snapshot.latestCompatible ?? snapshot.releases[0]?.version;
  const current = Boolean(latest && latest === snapshot.installed && !newer);
  const windowState = transitioning
    ? "Change pending"
    : snapshot.open
      ? "Open"
      : effectiveOpen
        ? "Awaiting confirmation"
        : "Closed";
  const last = snapshot.history[0];
  const closeAfterSuccess =
    snapshot.open &&
    last?.result === "UPDATED" &&
    last.completedAt &&
    (!snapshot.transition?.finishedAt ||
      Date.parse(last.completedAt) >=
        Date.parse(snapshot.transition.finishedAt));
  return (
    <section className={styles.firmwarePanel} aria-label="Firmware management">
      <section className={styles.overviewCard}>
        <div className={styles.eventRow}>
          <StateIcon tone={current ? "good" : newer ? "warning" : "neutral"} />
          <div>
            <h3>
              {current
                ? "Firmware is up to date"
                : newer
                  ? "Firmware update available"
                  : "Firmware status"}
            </h3>
            <p>
              {current
                ? "Your locker is running the latest compatible release."
                : newer
                  ? "A newer compatible build is ready."
                  : "No matching installed release confirmed."}
            </p>
          </div>
        </div>
        <div className={styles.builds}>
          {[
            ["Installed build", snapshot.installed],
            ["Latest available", latest],
          ].map(([title, v]) => (
            <div key={title}>
              <small>{title}</small>
              <strong>{buildInfo(v).label}</strong>
              <small>{buildInfo(v).revision}</small>
            </div>
          ))}
        </div>
        <dl>
          <dt>OTA capability</dt>
          <dd>
            {snapshot.capable ? "Enrolled" : "Compatible bootstrap required"}
          </dd>
          <dt>Update transport</dt>
          <dd>HTTPS · {snapshot.transport}</dd>
        </dl>
      </section>
      <section className={styles.actionCard} aria-label="Maintenance mode">
        <div className={styles.cardTitle}>
          <h4>
            <ShieldCheck size={16} /> Maintenance mode
          </h4>
          <span>{windowState}</span>
        </div>
        <p>
          {snapshot.transition?.status === "FAILED"
            ? "Last maintenance change failed."
            : transitioning
              ? "Waiting for the controller."
              : snapshot.open
                ? "Supervised installation window is open."
                : "Maintenance is required to install firmware."}
        </p>
        {closeAfterSuccess && (
          <p>
            Installation succeeded. Close maintenance mode to resume normal
            operation.
          </p>
        )}
        <label>
          Audit reason
          <input
            value={reason}
            minLength={10}
            maxLength={500}
            placeholder="Enter maintenance or installation reason"
            onChange={(e) => setReason(e.target.value)}
          />
        </label>
        {snapshot.control && (
          <button
            disabled={disabled}
            onClick={() => {
              const action = effectiveOpen ? "close" : "open";
              if (
                window.confirm(
                  `Confirm ${action} staging OTA maintenance for all lockers?`,
                )
              )
                void request(action);
            }}
          >
            {effectiveOpen ? "Close" : "Open"} maintenance mode
          </button>
        )}
      </section>
      <section className={styles.actionCard}>
        <h4>Install firmware</h4>
        {last && !last.result && <p>Current update · {stage(last)}</p>}
        {newer ? (
          <label>
            Release
            <select
              value={selected}
              onChange={(e) => setSelected(e.target.value)}
            >
              <option value="">Choose a release</option>
              {snapshot.releases.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.version}
                </option>
              ))}
            </select>
          </label>
        ) : (
          <p>
            {current && <CheckCircle size={14} />} No newer compatible release
            available.
          </p>
        )}
        <button
          disabled={
            disabled ||
            !snapshot.open ||
            !snapshot.eligible ||
            !snapshot.releases.some((r) => r.id === selected)
          }
          onClick={() => request("install")}
        >
          Approve installation
        </button>
      </section>
      <section className={styles.history}>
        <h4>Update history</h4>
        <ol>
          {snapshot.history.map((u) => {
            const at = u.completedAt ?? u.deliveredAt ?? u.issuedAt;
            return (
              <li key={u.id} className={styles.eventRow}>
                <StateIcon tone={updateTone(u.result)} />
                <div>
                  <strong>Build {buildInfo(u.release.version).label}</strong>
                  {u.resultReason && <p>{u.resultReason}</p>}
                  <time dateTime={at}>{formatDateTime(at)}</time>
                </div>
                <span className={styles.historyResult+" "+styles[updateTone(u.result)]}>{u.result ?? stage(u)}</span>
              </li>
            );
          })}
        </ol>
        {!snapshot.history.length && <p>No updates recorded.</p>}
      </section>
      <p role="status">{message}</p>
    </section>
  );
}
