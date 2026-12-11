import type { Snapshot } from "./live-hold-contract";

export function clearableReceipt(s: Snapshot) {
  return ["CANCELLED", "CANCELED", "EXPIRED"].includes(s.status) &&
    s.paymentState === "UNPAID" && !s.hasPayment && !s.reconciliationRequired;
}
export function holdRemaining(s: Snapshot, observedAt: number, current: number) {
  const elapsed = Math.max(0, current - observedAt);
  return Math.max(0, Date.parse(s.expiresAt) - Date.parse(s.serverNow) - elapsed);
}
export function holdClock(ms: number) {
  const seconds = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

// Presentation only: never use this label to authorize payment or access.
export function reservationLabel(s: Snapshot, remaining: number) {
  if (s.reconciliationRequired) return "Checking payment status";
  if (s.status === "HOLD") {
    if (remaining <= 0) return "Hold deadline reached — refresh status";
    if (s.paymentState === "UNPAID" && (!s.hasPayment || s.canPay === true)) return "Awaiting payment";
    return "Checking payment status";
  }
  if (s.status === "CONFIRMED" && s.paymentState === "SUCCEEDED" && s.hasPayment)
    return "Confirmed";
  if (s.status === "CANCELLED" || s.status === "CANCELED") return "Cancelled";
  if (s.status === "EXPIRED") {
    if (s.paymentState === "PROCESSING" || s.paymentState === "SUCCEEDED") return "Checking payment status";
    return "Expired unpaid hold";
  }
  return "Reservation status needs verification";
}

// Presentation only; server status remains authoritative.
export function reservationWindowLabel(startTime: string, endTime: string, now: number) {
  const start = new Date(startTime), end = new Date(endTime), today = new Date(now);
  const time = (d: Date) => d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
  const day = (d: Date) => d.toDateString() === today.toDateString() ? "Today" :
    d.toLocaleDateString("en-US", { month: "short", day: "numeric", ...(d.getFullYear() !== today.getFullYear() ? { year: "numeric" } : {}) });
  return `${day(start)} · ${time(start)} – ${start.toDateString() === end.toDateString() ? "" : day(end) + " · "}${time(end)}`;
}

export function reservationListPresentation(snapshot: Snapshot | null, remaining: number) {
  if (snapshot && clearableReceipt(snapshot))
    return { heading: "Past reservations", action: "View details", past: true };
  if (snapshot?.status === "HOLD" && remaining > 0 && snapshot.paymentState === "UNPAID" && (!snapshot.hasPayment || snapshot.canPay === true) && !snapshot.reconciliationRequired)
    return { heading: "Pending reservation", action: "Resume checkout", past: false };
  if (snapshot?.status === "CONFIRMED" && snapshot.paymentState === "SUCCEEDED" && snapshot.hasPayment && !snapshot.reconciliationRequired)
    return { heading: "Live reservation", action: "View reservation", past: false };
  return { heading: "Reservation status", action: "Check reservation status", past: false };
}

export function serverTime(s: Snapshot, observedAt: number, now: number) {
  return Date.parse(s.serverNow) + Math.max(0, now - observedAt);
}

export function liveReservationStatus(s: Snapshot, now: number) {
  if (s.reconciliationRequired) return "unverified";
  if (s.status === "HOLD") return now < Date.parse(s.expiresAt) ? "pending" : "unverified";
  if (s.status === "CANCELLED" || s.status === "CANCELED") return "cancelled";
  if (s.status === "EXPIRED") return "expired";
  if (s.status !== "CONFIRMED" || s.paymentState !== "SUCCEEDED" || !s.hasPayment)
    return "unverified";
  if (now < Date.parse(s.startTime)) return "upcoming";
  if (now < Date.parse(s.endTime)) return "active";
  return "expired";
}

export const reservationGroups = ["active", "pending", "upcoming", "past"] as const;

export function reservationGroup(snapshot: Snapshot, now: number): typeof reservationGroups[number] {
  const status = liveReservationStatus(snapshot, now);
  if (status === "expired" || status === "cancelled") return "past";
  return status === "unverified" ? "pending" : status;
}

export function receiptBooking(s: Snapshot): import("./model").Booking {
  const start = Date.parse(s.startTime);
  return { id: s.id, start, hours: (Date.parse(s.endTime) - start) / 3600000,
    locker: { id: s.lockerId, code: s.locker?.code ?? "Locker", displayName: s.locker?.displayName, location: s.locker?.location ?? "Locker location" } };
}
