import FirmwarePanel, { useFirmware, buildInfo, stage } from "./FirmwarePanel";
import { StateIcon, updateTone, type Tone } from "./StateIcon";
import { useEffect, useRef, useState } from "react";
import { X, ChevronDown } from "lucide-react";
import { formatDateTime } from "../lib/ui";
import DeviceStatus from "./DeviceStatus";
import PulseFields from "./PulseFields";
import CommandReview from "./CommandReview";
import { statusLabel, readable, type Device } from "./device-model";
import styles from "./devices.module.css";

import Cooldown, { type ClockSample } from "./Cooldown";

export type Feedback = { id: string; error: boolean; text: string };
export default function DeviceDrawer({
  device,
  disconnected,
  close,
  opener,
  busy,
  feedback,
  pulse,
  clock,
  revalidate,
}: {
  device?: Device;
  disconnected: boolean;
  close: () => void;
  opener: HTMLElement | null;
  busy: boolean;
  feedback: Feedback | null;
  clock: ClockSample | null;
  revalidate: (force?: boolean) => void;
  pulse: (d: Device, form: HTMLFormElement) => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [tab, setTab] = useState<"General" | "Firmware">("General");
  const { snapshot, refresh } = useFirmware(device?.id, device);
  const events: {
    id: string;
    at: string;
    title: string;
    detail?: string;
    tone: Tone;
    command?: Device["commands"][number];
  }[] = [];
  for (const c of device?.commands ?? []) {
    events.push({
      id: c.id,
      at: c.completedAt ?? c.issuedAt,
      title: statusLabel(c.status),
      detail: `${c.pulseMs / 1000} s · ${c.reason}`,
      command: c,
      tone:
        c.status === "OUTPUT_PULSE_COMPLETED"
          ? "good"
          : ["REJECTED", "FAILED"].includes(c.status)
            ? "danger"
            : "warning",
    });
    if (c.completedAt)
      events.push({
        id: "request-" + c.id,
        at: c.issuedAt,
        title: "Unlock requested",
        detail: c.reason,
        tone: "neutral",
      });
  }
  for (const u of snapshot?.history ?? [])
    events.push({
      id: "fw-" + u.id,
      at: u.completedAt ?? u.deliveredAt ?? u.issuedAt,
      title:
        u.result === "UPDATED"
          ? "Firmware updated successfully"
          : "Firmware update",
      detail: `Build ${buildInfo(u.release.version).label} · ${stage(u)}`,
      tone: updateTone(u.result),
    });
  for (const edge of snapshot?.outputEvents ?? [])
    events.push({
      id: "out-" + edge.id,
      at: new Date(edge.at).toISOString(),
      title:
        edge.state === "ACTIVE"
          ? "Solenoid output energized"
          : "Solenoid output inactive",
      detail: edge.applied === false ? "Historical observation" : undefined,
      tone: edge.state === "ACTIVE" ? "warning" : "neutral",
    });
  const transition = snapshot?.transition;
  if (transition?.finishedAt)
    events.push({
      id: "window",
      at: transition.finishedAt,
      title: `Maintenance mode · ${transition.operation}`,
      detail: readable(transition.status),
      tone: transition.status === "FAILED" ? "danger" : "neutral",
    });
  events.sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  useEffect(() => {
    const dialog = ref.current!;
    const previous = document.body.style.overflow;
    dialog.showModal();
    document.body.style.overflow = "hidden";
    dialog.querySelector("button")?.focus();
    return () => {
      dialog.close();
      document.body.style.overflow = previous;
      if (opener?.isConnected) opener.focus();
      else document.getElementById("lockers-title")?.focus();
    };
  }, [opener]);
  return (
    <dialog
      ref={ref}
      aria-labelledby="device-title"
      className={styles.drawer}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onClick={(e) => {
        if (e.target !== e.currentTarget) return;
        const r = e.currentTarget.getBoundingClientRect();
        if (
          e.clientX < r.left ||
          e.clientX > r.right ||
          e.clientY < r.top ||
          e.clientY > r.bottom
        )
          close();
      }}
      onKeyDown={(e) => {
        if (e.key !== "Tab") return;
        const controls = [
          ...e.currentTarget.querySelectorAll<HTMLElement>(
            "button:enabled, input:enabled, textarea:enabled, select:enabled, summary, a[href]",
          ),
        ].filter(
          (el) => el.getClientRects().length && !el.matches(":disabled"),
        );
        const target = e.shiftKey ? controls.at(-1) : controls[0];
        if (
          document.activeElement ===
          (e.shiftKey ? controls[0] : controls.at(-1))
        ) {
          e.preventDefault();
          target?.focus();
        }
      }}
    >
      <header className={styles.drawerHead}>
        <div>
          <h2 id="device-title">
            {device ? "Locker " + (device.locker.displayName ?? device.locker.code) : "Device unavailable"}
          </h2>
          {device && (
            <p className={styles.deviceId}>Device controls · {device.id}</p>
          )}
        </div>
        <button
          type="button"
          className={styles.iconButton}
          aria-label="Close device controls"
          onClick={close}
        >
          <X size={19} />
        </button>
      </header>
      {device ? (
        <>
          <div className={styles.fixedControls}>
            <section aria-label="Live device status">
              <DeviceStatus device={device} disconnected={disconnected} large />
            </section>
            <div
              role="tablist"
              aria-label="Locker management"
              className={styles.tabs}
            >
              {(["General", "Firmware"] as const).map((name) => (
                <button
                  key={name}
                  role="tab"
                  id={"tab-" + name}
                  aria-controls={"panel-" + name}
                  aria-selected={tab === name}
                  tabIndex={tab === name ? 0 : -1}
                  onClick={() => setTab(name)}
                  onKeyDown={(e) => {
                    if (
                      !["ArrowLeft", "ArrowRight", "Home", "End"].includes(
                        e.key,
                      )
                    )
                      return;
                    e.preventDefault();
                    const next =
                      e.key === "Home"
                        ? "General"
                        : e.key === "End"
                          ? "Firmware"
                          : name === "General"
                            ? "Firmware"
                            : "General";
                    setTab(next);
                    document.getElementById("tab-" + next)?.focus();
                  }}
                >
                  {name}
                  {name === "Firmware" &&
                    Boolean(snapshot?.releases.length) && (
                      <span
                        className={styles.dot}
                        aria-label="Update available"
                      />
                    )}
                </button>
              ))}
            </div>
          </div>
          <div
            role="tabpanel"
            aria-labelledby="tab-General"
            id="panel-General"
            hidden={tab !== "General"}
            className={styles.drawerBody}
          >
            <h3>Device overview</h3>
            <dl className={styles.overviewRows}>
              <dt>Connection</dt>
              <dd>{snapshot?.transport ?? "Unknown"}</dd>
              <dt>Installed firmware</dt>
              <dd>
                {snapshot?.installed
                  ? "Build " + buildInfo(snapshot.installed).label
                  : "Unknown"}
              </dd>
            </dl>
            <section className={styles.panel}>
              <h3>Supervised unlock test</h3>
              {device.online && device.unlock.allowed && !disconnected ? (
                <>
                  <p>
                    Only perform a test while physically observing the locker
                    mechanism.
                  </p>
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      pulse(device, e.currentTarget);
                    }}
                  >
                    <fieldset disabled={busy} className={styles.controls}>
                      <legend className="sr-only">
                        Unlock test for {(device.locker.displayName ?? device.locker.code)}
                      </legend>
                      <PulseFields device={device} />
                      <button type="submit" className="button">
                        {busy ? "Sending…" : "Send unlock pulse"}
                      </button>
                    </fieldset>
                  </form>
                </>
              ) : (
                <p>
                  {disconnected
                    ? "Waiting for a fresh device update."
                    : device.unlock.blockedReason ||
                      "Waiting for a safe device state."}
                  {device.unlock.cooldownUntil && !disconnected && (
                    <Cooldown
                      key={device.unlock.cooldownUntil}
                      until={device.unlock.cooldownUntil}
                      clock={clock}
                      revalidate={revalidate}
                    />
                  )}
                </p>
              )}
            </section>
            {feedback?.id === device.id && (
              <p
                className={"alert " + (feedback.error ? "alert-error" : "")}
                role={feedback.error ? "alert" : "status"}
              >
                {feedback.text}
              </p>
            )}
            <CommandReview
              device={device}
              disabled={busy || disconnected}
              revalidate={revalidate}
            />
            <section className={styles.history}>
              <h3>Recent activity</h3>
              {!!device.unresolvedCommandCount && (
                <p role="status">
                  {device.unresolvedCommandCount} unresolved command(s) require
                  review, including history outside this recent list.
                </p>
              )}
              {!!device.commandReconciliations?.length && (
                <p>
                  Historical uncertainty acknowledged by{" "}
                  {device.commandReconciliations[0].operatorId} at{" "}
                  {formatDateTime(
                    device.commandReconciliations[0].acknowledgedAt,
                  )}
                  . This is not proof of pulse completion. Current readiness is
                  checked separately.
                </p>
              )}
              {events.length ? (
                <ol>
                  {events.slice(0, expanded ? undefined : 3).map((event) => {
                    const c = event.command;
                    return (
                      <li key={event.id} className={styles.eventRow}>
                        <StateIcon tone={event.tone} />
                        <div>
                          <strong>{event.title}</strong>
                          <p>{event.detail}</p>
                          <time dateTime={event.at}>
                            {formatDateTime(event.at)}
                          </time>
                          {c?.status === "EXPIRED_UNKNOWN" && (
                            <p>
                              No result received. The pulse may have occurred.
                            </p>
                          )}
                          {c?.reconciliation && (
                            <details>
                              <summary>
                                Operator acknowledgement · outcome preserved
                              </summary>
                              <p>
                                {c.reconciliation.operatorId} ·{" "}
                                {formatDateTime(
                                  c.reconciliation.acknowledgedAt,
                                )}
                              </p>
                              <p>
                                Outcome at review:{" "}
                                {c.reconciliation.originalResult
                                  ? statusLabel(c.reconciliation.originalResult)
                                  : "No device result"}
                                .
                              </p>
                              <p>Reason: {c.reconciliation.reason}</p>
                              <p>Evidence: {c.reconciliation.evidence}</p>
                              <p>
                                Later device reports do not replace this
                                acknowledgement.
                              </p>
                            </details>
                          )}
                          {c?.resultReason && (
                            <details>
                              <summary>Device report</summary>
                              <p>{readable(c.resultReason)}</p>
                            </details>
                          )}
                        </div>
                      </li>
                    );
                  })}
                </ol>
              ) : (
                <p className={styles.caption}>No activity recorded.</p>
              )}
              {events.length > 3 && (
                <button
                  className={styles.more}
                  aria-expanded={expanded}
                  onClick={() => setExpanded((v) => !v)}
                >
                  {expanded ? "Show less" : "Show more"}{" "}
                  <ChevronDown size={15} aria-hidden="true" />
                </button>
              )}
            </section>
          </div>
          <div
            role="tabpanel"
            aria-labelledby="tab-Firmware"
            id="panel-Firmware"
            hidden={tab !== "Firmware"}
            className={styles.drawerBody}
          >
            <FirmwarePanel
              id={device.id}
              snapshot={snapshot}
              refresh={refresh}
              disconnected={disconnected}
            />
          </div>
        </>
      ) : (
        <p className={styles.drawerBody}>This device is no longer listed.</p>
      )}
    </dialog>
  );
}
