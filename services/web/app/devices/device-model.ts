export const statusLabels: Record<string, string> = {
  OUTPUT_PULSE_COMPLETED: "Pulse completed",
  EXPIRED_UNKNOWN: "Expired · outcome unknown",
  REJECTED: "Rejected",
  QUEUED: "Queued",
  PENDING: "Command pending",
  FAILED: "Command failed",
  UNKNOWN: "Physical outcome unknown",
  DELIVERED: "Delivery attempted",
};

export function readable(value: string) {
  return (
    value.charAt(0).toUpperCase() +
    value.slice(1).toLowerCase().replaceAll("_", " ")
  );
}

export type Device = {
  id: string;
  lockerId: string;
  online: boolean;
  lastSeen: string | null;
  doorState: string;
  doorObservedAt?: string | null;
  doorFresh?: boolean;
  snapshotAtMs?: number;
  freshnessMs?: number;
  outputState: string;
  outputObservedAt?: string | null;
  outputFresh?: boolean;
  actuationEnabled: boolean;
  maxPulseMs: number;
  locker: { code: string; displayName?: string | null };
  unlock: {
    allowed: boolean;
    blockedReason: string | null;
    maxPulseMs: number;
    cooldownUntil: string | null;
  };
  unresolvedCommandCount?: number;
  commandReconciliations?: { operatorId: string; acknowledgedAt: string }[];
  commands: {
    id: string;
    status: string;
    issuedAt: string;
    pulseMs: number;
    reason: string;
    resultReason: string | null;
    completedAt: string | null;
    reconciliation?: {
      operatorId: string;
      acknowledgedAt: string;
      reason: string;
      evidence: string;
      originalResult: string | null;
    } | null;
  }[];
};

export const statusLabel = (status: string) =>
  statusLabels[status] ?? readable(status);
