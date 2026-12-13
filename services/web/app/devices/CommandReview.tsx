import { useState, type FormEvent } from "react";
import { apiUrl, authFetch } from "../lib/auth";
import { formatDateTime } from "../lib/ui";
import { readable, type Device } from "./device-model";
import styles from "./devices.module.css";

type Command = {
  id: string;
  issuedAt: string;
  expiresAt: string;
  result: string | null;
};

export default function CommandReview({
  device,
  disabled,
  revalidate,
}: {
  device: Device;
  disabled: boolean;
  revalidate: (force: boolean) => void;
}) {
  const [commands, setCommands] = useState<Command[]>([]);
  const [selected, setSelected] = useState("");
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const base = "/v1/admin/devices/" + encodeURIComponent(device.id);
  const unresolved = !!device.unresolvedCommandCount;
  const target = commands.find((c) => c.id === selected);
  const recent = device.commands.find((c) => c.id === selected);
  const safeSnapshot =
    !disabled &&
    device.online &&
    device.doorFresh &&
    device.doorState === "CLOSED" &&
    device.outputFresh &&
    device.outputState === "INACTIVE";
  const changed =
    device.commands.some((c) => ["DELIVERED", "PENDING"].includes(c.status)) ||
    (recent && (recent.reconciliation || recent.status !== (target?.result ?? "EXPIRED_UNKNOWN")));

  async function load() {
    setPending(true);
    setError("");
    setMessage("");
    setSelected("");
    setCommands([]);
    try {
      const response = await authFetch(apiUrl(base + "/reliability"), {
        cache: "no-store",
        signal: AbortSignal.timeout(10000),
      });
      if (!response.ok) throw new Error();
      const { unresolvedCommands: rows }: { unresolvedCommands: Command[] } = await response.json();
      // Only use server time. The API rechecks expiry and other live work under lock.
      const now = device.snapshotAtMs ?? NaN;
      if (rows.some((c) => c.result === null && !(Date.parse(c.expiresAt) <= now))) {
        setMessage("A command may still be live. Wait for its result or expiry, then review again.");
        return;
      }
      const eligible = rows.filter(
        (c) => c.id && Date.parse(c.expiresAt) <= now && (c.result === null || c.result === "UNKNOWN"),
      );
      if (!eligible.length) setMessage("No expired commands are available for review.");
      setCommands(eligible);
    } catch {
      setError("Could not load command history. Refresh before reviewing.");
    } finally {
      setPending(false);
      revalidate(true);
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!target || pending || !unresolved || !safeSnapshot || changed) return;
    const fields = new FormData(event.currentTarget);
    const reason = String(fields.get("reason") ?? "").trim();
    const evidence = String(fields.get("evidence") ?? "").trim();
    const physicalSafetyConfirmed = fields.get("physicalSafetyConfirmed") === "on";
    if (
      !physicalSafetyConfirmed ||
      reason.length < 10 ||
      reason.length > 500 ||
      evidence.length < 10 ||
      evidence.length > 2000
    ) {
      setError(
        "Confirm physical safety and enter at least 10 characters in each field, excluding surrounding spaces.",
      );
      return;
    }

    setPending(true);
    setError("");
    try {
      const response = await authFetch(
        apiUrl(base + "/commands/" + encodeURIComponent(target.id) + "/reconciliation"),
        {
          method: "POST",
          signal: AbortSignal.timeout(10000),
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ reason, evidence, physicalSafetyConfirmed }),
        },
      );
      if (response.status === 409) {
        setError("Command history changed or a command is live. Review again before proceeding.");
        return;
      }
      if (response.status === 403) {
        setError("An identified administrator is required to acknowledge uncertainty.");
        return;
      }
      if (response.status !== 200) throw new Error();
      const result = await response.json();
      if (
        result.unlockRequested !== false ||
        result.acknowledgement?.commandId !== target.id ||
        result.acknowledgement.deviceId !== device.id
      )
        throw new Error();
      setMessage(
        "Acknowledgement recorded. Outcome preserved. No unlock requested. Readiness requires a newer accepted heartbeat and all safety checks.",
      );
    } catch {
      setError("Acknowledgement unconfirmed. Check command history before trying again.");
    } finally {
      setCommands([]);
      setSelected("");
      setPending(false);
      revalidate(true);
    }
  }

  return (
    <>
      {message && (
        <p role="status" className="alert">
          {message}
        </p>
      )}
      {error && (
        <p role="alert" className="alert alert-error">
          {error}
        </p>
      )}
      {unresolved && (
        <section aria-label="Command reconciliation" className={styles.panel}>
          <h3>Command reconciliation</h3>
          <p>
            Review one expired command. This permanently records your assessment without retrying the
            pulse or changing its outcome.
          </p>
          <button type="button" className={styles.more} disabled={pending || disabled} onClick={load}>
            {commands.length ? "Reload command history" : "Review unresolved commands"}
          </button>
          {!!commands.length && (
            <label className={"field " + styles.commandPicker}>
              Expired command
              <select
                value={selected}
                disabled={pending}
                onChange={(e) => {
                  setSelected(e.target.value);
                  setError("");
                }}
              >
                <option value="">Choose a command</option>
                {commands.map((c) => (
                  <option key={c.id} value={c.id}>
                    {formatDateTime(c.issuedAt)} · {c.id}
                  </option>
                ))}
              </select>
            </label>
          )}
          {target && (
            <>
              <p className={styles.deviceId}>
                Command {target.id} · {target.result ?? "No device result"}
                {recent?.resultReason && " · " + readable(recent.resultReason)}
              </p>
              <p className={styles.deviceId}>
                Issued {target.issuedAt} · Expired {target.expiresAt}
              </p>
              {changed ? (
                <p role="alert">Command changed. Reload command history.</p>
              ) : !safeSnapshot ? (
                <p role="status">
                  Waiting for fresh CLOSED and INACTIVE readings from the online device.
                </p>
              ) : (
                <form key={target.id} onSubmit={submit} autoComplete="off">
                  <fieldset disabled={pending} className={styles.controls}>
                    <label className="field">
                      Reason (10–500 characters)
                      <textarea
                        name="reason"
                        required
                        minLength={10}
                        maxLength={500}
                        rows={2}
                        placeholder="Why is it safe to proceed despite uncertainty?"
                      />
                    </label>
                    <label className="field">
                      Evidence (10–2000 characters)
                      <textarea
                        name="evidence"
                        required
                        minLength={10}
                        maxLength={2000}
                        rows={3}
                        placeholder="Physical inspection and relevant logs. Omit secrets."
                      />
                    </label>
                    <label className={styles.confirm}>
                      <input name="physicalSafetyConfirmed" type="checkbox" required />I physically
                      inspected this locker, reviewed outstanding work and confirmed it is safe.
                    </label>
                    <button className="button" type="submit">
                      {pending ? "Recording…" : "Acknowledge uncertainty"}
                    </button>
                  </fieldset>
                </form>
              )}
            </>
          )}
        </section>
      )}
    </>
  );
}
