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
  release: { version: string };
};
type Snapshot = {
  observedAtMs: number;
  installed: string;
  capable: boolean;
  eligible: boolean;
  transport: string;
  open: boolean;
  control: boolean;
  transition: { operation: string; status: string } | null;
  releases: Release[];
  history: Update[];
  pilot?: boolean;
  policy?: string;
  minutes?: number | null;
  startUtc?: number | null;
  automaticPaused?: boolean;
  maintenanceUpdateId?: string | null;
  deferredReason?: string | null;
  outputEvents?: {id:string; at:number; state:string}[];
};

function stage(u: Update, observedAtMs: number) {
  if (u.resultReason === "ROLLED_BACK") return "Rollback reported";
  if (u.result) return [u.result, u.resultReason].filter(Boolean).join(" · ");
  if (u.progress) return u.progress;
  if (u.deliveredAt) return "Manifest delivered · awaiting device result";
  return Date.parse(u.expiresAt) <= observedAtMs
    ? "Expired before delivery"
    : "Approved · awaiting device";
}

export default function FirmwarePanel({
  id,
  revision,
  disconnected,
}: {
  id: string;
  revision: object;
  disconnected: boolean;
}) {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [policy, setPolicy] = useState("");
  const [startUtc, setStartUtc] = useState("00:00");
  const [minutes, setMinutes] = useState(60);
  const [selected, setSelected] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [retry, setRetry] = useState(0);
  const dirty = useRef(true);
  useEffect(() => { dirty.current = true; }, [revision]);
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
        const r = await authFetch(apiUrl("/v1/admin/devices/" + encodeURIComponent(id) + "/firmware-management"),
          { cache: "no-store", signal: AbortSignal.any([controller.signal, AbortSignal.timeout(6000)]) });
        if (!r.ok) throw Error();
        const data: Snapshot = await r.json();
        // Older APIs omit the snapshot timestamp during a rolling upgrade.
        data.observedAtMs ??= Date.now();
        if (active) setSnapshot(data);
      } catch {
        if (active) setSnapshot(null);
      } finally {
        pending = false;
      }
    };
    void refresh();
    const timer = setInterval(() => void refresh(), 1000);
    const fallback = setInterval(() => { dirty.current = true; void refresh(); }, 10000);
    return () => { active = false; clearInterval(timer); clearInterval(fallback); controller.abort(); };
  }, [id, retry]);
  const transitioning =
    snapshot?.transition &&
    ["QUEUED", "APPLYING"].includes(snapshot.transition.status);
  const disabled =
    busy || disconnected || !!transitioning || reason.trim().length < 10;
  async function request(operation: "open" | "close" | "install" | "policy" | "reconcile") {
    if (disabled || !snapshot) return;
    setBusy(true);
    setMessage("");
    try {
      const install = operation === "install";
      const response = await authFetch(
        apiUrl(
          "/v1/admin/devices/" +
            encodeURIComponent(id) +
            (operation === "reconcile" ? "/firmware-updates/" + encodeURIComponent(snapshot.maintenanceUpdateId!) + "/reconcile" : install ? "/firmware-updates" : operation === "policy" ? "/firmware-policy" : "/firmware-window"),
        ),
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(
            install ? { releaseId: selected, reason } : operation === "policy"
              ? { policy, reason, startUtc:Number(startUtc.slice(0,2))*60+Number(startUtc.slice(3)), minutes }
              : { operation, reason },
          ),
        },
      );
      if (!response.ok)
        throw Error((await response.json()).message || "Request rejected");
      setMessage(
        install
          ? "Installation approved. Waiting for the device."
          : operation === "reconcile" ? "Device evidence verified. Maintenance resolved." : operation === "policy" ? "Update policy saved." : "Window change requested. Waiting for the controller.",
      );
      setReason("");
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Request failed");
    } finally {
      setBusy(false);
      setRetry((x) => x + 1);
    }
  }
  return (
    <section className={styles.firmwarePanel} aria-label="Firmware management">
      <h3>Firmware</h3>
      {!snapshot ? (
        <p>
          Firmware status unavailable.{" "}
          <button onClick={() => setRetry((x) => x + 1)}>Refresh</button>
        </p>
      ) : (
        <>
          <dl>
            <dt>Installed</dt>
            <dd>{snapshot.installed}</dd>
            <dt>Connection</dt>
            <dd>{snapshot.transport}</dd>
            <dt>OTA capability</dt>
            <dd>
              {snapshot.capable
                ? "Enrolled firmware"
                : "Compatible bootstrap required"}
            </dd>
            <dt>Available update</dt>
            <dd>
              {snapshot.releases[0]?.version ?? "No newer compatible release"}
            </dd>
            <dt>Update policy</dt><dd>{snapshot.policy ?? "MANUAL"}</dd>
            {snapshot.policy === "SCHEDULED" && snapshot.startUtc != null && <><dt>Daily maintenance</dt>
              <dd>{String(Math.floor(snapshot.startUtc/60)).padStart(2,"0")}:{String(snapshot.startUtc%60).padStart(2,"0")} UTC · {snapshot.minutes} minutes</dd></>}
            <dt>Staging maintenance window</dt>
            <dd>
              {snapshot.open ? "Open" : "Closed"}
              {snapshot.transition &&
                " · " +
                  snapshot.transition.operation +
                  " " +
                  snapshot.transition.status.toLowerCase()}
            </dd>
          </dl>
          <p>
            {snapshot.deferredReason ?? (snapshot.eligible
              ? "Device checks passed."
              : "Installation unavailable until the maintenance and device checks pass.")}
          </p>
          <label>
            Release{" "}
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
          <label>
            Audit reason{" "}
            <input
              value={reason}
              minLength={10}
              maxLength={500}
              onChange={(e) => setReason(e.target.value)}
            />
          </label>
          <div>
            <button
              disabled={
                disabled ||
                !snapshot.eligible ||
                !snapshot.releases.some((r) => r.id === selected)
              }
              onClick={() => request("install")}
            >
              Approve installation
            </button>
          </div>
          {snapshot.pilot && <details>
            <summary>Change update policy</summary>
            <label>Installation policy<select value={policy} onChange={e=>setPolicy(e.target.value)}>
              <option value="">Choose policy</option><option value="MANUAL">Manual approval</option>
              <option value="AUTOMATIC">Automatic when safe</option><option value="SCHEDULED">Daily maintenance period</option>
            </select></label>
            {policy === "SCHEDULED" && <>
              <label>Start time (UTC)<input type="time" value={startUtc} onChange={e=>setStartUtc(e.target.value)} /></label>
              <label>Duration (minutes)<input type="number" min={15} max={1440} value={minutes} onChange={e=>setMinutes(Number(e.target.value))} /></label>
            </>}
            {snapshot.automaticPaused && <p>Automatic installation is paused.</p>}
            <button disabled={disabled || !policy} onClick={()=>{
              if(window.confirm("Apply this firmware policy to this locker?")) void request("policy");
            }}>Save policy</button>
          </details>}
          {snapshot.control && (
            <details>
              <summary>Advanced maintenance</summary>
              <p>The staging window affects every locker.</p>
              <button disabled={disabled} onClick={() => {
                const action = snapshot.open ? "close" : "open";
                if (window.confirm(`Confirm ${action} staging OTA maintenance for all lockers?`)) void request(action);
              }}>{snapshot.open ? "Close" : "Open"} staging OTA window</button>
            </details>
          )}
          {snapshot.maintenanceUpdateId && <details>
            <summary>Recovery and reconciliation</summary>
            <p>The locker stays in maintenance until the server verifies a fresh healthy boot, closed door, inactive output and a resolved installation.</p>
            <button disabled={disabled} onClick={() => {
              if (window.confirm("Verify the device evidence and release this locker only if its update is resolved?"))
                void request("reconcile");
            }}>Reconcile maintenance</button>
          </details>}
          {Boolean(snapshot.outputEvents?.length) && <details>
            <summary>Commanded output history</summary>
            <ul>{snapshot.outputEvents?.map(edge => <li key={edge.id}>
              {edge.state === "ACTIVE" ? "Energized" : "Inactive"} · <time>{new Date(edge.at).toISOString()}</time>
            </li>)}</ul>
          </details>}
          <h4>Update history</h4>
          {snapshot.history.length ? (
            <ul>
              {snapshot.history.map((u) => (
                <li key={u.id}>
                  {u.release.version} · {stage(u, snapshot.observedAtMs)}{snapshot.maintenanceUpdateId === u.id && (u.result || Date.parse(u.expiresAt) <= snapshot.observedAtMs) ? " · Recovery required" : ""} ·{" "}
                  {formatDateTime(u.issuedAt)}
                </li>
              ))}
            </ul>
          ) : (
            <p>No updates recorded.</p>
          )}
        </>
      )}
      <p role="status">{message}</p>
    </section>
  );
}
