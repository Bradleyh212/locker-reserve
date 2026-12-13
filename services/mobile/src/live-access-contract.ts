import { localBase, physicalId, trustedRemote, uuid } from "./live-hold-contract.ts";
import { liveReservationStatus } from "./live-checkout-state.ts";
import type { Sample } from "./live-payment.ts";

export type Command = { commandId: string; status: string; acknowledged: boolean; completedAt?: string | null };
export type Readiness = {
  available: boolean; code: string; paymentState: string; serverNow: string;
  authorizationValidUntil?: string | null;
  unlockMode?: "PHYSICAL";
  retryAt?: string; commands: Command[];
  output?: { state: "ACTIVE" | "INACTIVE"; expiresAt: string } | null;
  door: { state: string; observedAt: string | null; expiresAt?: string | null; fresh: boolean } | null;
};

const timestamp = (value: unknown): value is string =>
  typeof value === "string" && Number.isFinite(Date.parse(value));

export function parseCommand(input: unknown): Command {
  const command = input as Command;
  if (!command || typeof command.commandId !== "string" || !uuid.test(command.commandId) ||
      typeof command.status !== "string" || typeof command.acknowledged !== "boolean" ||
      (command.completedAt != null && !timestamp(command.completedAt)))
    throw Error("Unexpected unlock response");
  return command;
}

export function parseReadiness(input: unknown): Readiness {
  const r = input as Readiness;
  if (!r || typeof r.available !== "boolean" || typeof r.code !== "string" ||
      (r.unlockMode !== undefined && r.unlockMode !== "PHYSICAL") ||
      typeof r.paymentState !== "string" || !timestamp(r.serverNow) ||
      (r.authorizationValidUntil != null && !timestamp(r.authorizationValidUntil)) ||
      (r.retryAt !== undefined && !timestamp(r.retryAt)) || !Array.isArray(r.commands) || r.commands.length > 10 ||
      (r.output != null && (!["ACTIVE", "INACTIVE"].includes(r.output.state) || !timestamp(r.output.expiresAt))) ||
      (r.door !== null && (!r.door || !["OPEN", "CLOSED", "UNKNOWN"].includes(r.door.state) ||
        typeof r.door.fresh !== "boolean" || (r.door.observedAt !== null && !timestamp(r.door.observedAt)) ||
        (r.door.expiresAt != null && !timestamp(r.door.expiresAt)))))
    throw Error("Unexpected locker status");
  r.commands.forEach(parseCommand);
  return r;
}

export function remainingBound(r: Readiness, until?: string | null) {
  return timestamp(until) ? Math.max(0, Date.parse(until) - Date.parse(r.serverNow)) : 0;
}

export function freshDoor(r: Readiness, elapsed: number) {
  return r.door?.fresh && timestamp(r.door.observedAt) && elapsed < remainingBound(r, r.door.expiresAt)
    ? r.door.state : "UNKNOWN";
}

export function canUnlock(
  base: string, sample: Sample, access: Readiness, observedAt: number, current: number,
  savedCommand?: Command | null,
) {
  const elapsed = Math.max(0, current - observedAt);
  const origin = base.replace(/\/$/, "");
  const enabled = origin === localBase || (trustedRemote(origin) && sample.value.lockerId === physicalId && access.unlockMode === "PHYSICAL");
  const outputSafe = access.output
    ? access.output.state === "INACTIVE" && elapsed < remainingBound(access, access.output.expiresAt)
    : origin === localBase;
  return enabled && access.available && access.code === "READY" && !access.retryAt && outputSafe &&
    (!savedCommand || mayReplaceKey(savedCommand)) && access.commands.every(mayReplaceKey) &&
    elapsed < remainingBound(access, access.authorizationValidUntil) &&
    access.paymentState === "SUCCEEDED" && freshDoor(access, elapsed) === "CLOSED" &&
    liveReservationStatus(sample.value, Date.parse(access.serverNow) + elapsed) === "active";
}

export function mayReplaceKey(command: Command | null) {
  return !!command && (
    (command.status === "OUTCOME_UNKNOWN" && command.acknowledged === true) ||
    ["OUTPUT_PULSE_COMPLETED", "REJECTED", "FAILED", "EXPIRED"].includes(command.status)
  );
}

// Recovery is read-only. A failed lookup must not be treated as a missing
// command, even when the concurrent readiness check succeeds.
export async function readUnlockChecks(
  readiness: () => Promise<Readiness | null>,
  loadKey: () => Promise<string | null>,
  lookup: (key: string) => Promise<Command | null>,
) {
  const [status, recovery] = await Promise.all([
    readiness().then(access => ({ access, accessReceivedAt: performance.now() })),
    loadKey().then(async key => ({ key, command: key ? await lookup(key) : null })),
  ]);
  return { ...status, ...recovery };
}

export function currentCommand(state: {
  key: string | null; command: Command | null; access: Readiness | null;
}) {
  // Never present an older command's completion for a missing saved request.
  const blocking = state.access?.commands.find(c => !mayReplaceKey(c));
  return blocking ?? (state.key ? state.command : state.access?.commands[0]);
}

export async function requestOnce(
  savedKey: string | null, previous: Command | null, persist: () => Promise<string>,
  allowed: () => boolean, post: (key: string) => Promise<Command>,
) {
  if (!allowed() || (previous && !mayReplaceKey(previous))) return null;
  const key = savedKey && !previous ? savedKey : await persist();
  if (!allowed()) return null;
  return post(key);
}

// Data returned by the server, anchored to a monotonic local clock. Eligibility
// still requires a fresh READY response after this display reaches zero.
export function retryDelay(r: Readiness, receivedAt: number, current: number) {
  return Math.max(0, receivedAt + remainingBound(r, r.retryAt) - current);
}


// While the firmware result and fresh door/output telemetry converge, check
// briefly at the in-flight cadence. A fresh server READY still gates any POST.
export function nextAccessPoll(r: Readiness | null | undefined, command: Command | null | undefined,
  receivedAt: number, current: number) {
  if (r?.retryAt) return Math.max(100, retryDelay(r, receivedAt, current));
  if (command?.status === "PENDING" || command?.status === "DELIVERY_ATTEMPTED") return 900;
  if (r?.code === "LOCKER_UNAVAILABLE" && command?.status === "OUTPUT_PULSE_COMPLETED" &&
      timestamp(command.completedAt)) {
    const elapsed = Math.max(0, Date.parse(r.serverNow) - Date.parse(command.completedAt)) +
      Math.max(0, current - receivedAt);
    if (elapsed < 10000) return 900;
  }
}
