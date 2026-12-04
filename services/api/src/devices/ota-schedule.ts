// UTC minute-of-day. A cross-midnight period belongs to the day it starts on.
export function inMaintenancePeriod(now: Date, start: number | null, duration: number | null, requiredMinutes: number) {
  if (start === null || duration === null || start < 0 || start > 1439 || duration < requiredMinutes || duration > 1440)
    return false;
  const minute = now.getUTCHours() * 60 + now.getUTCMinutes() + now.getUTCSeconds() / 60;
  return (minute - start + 1440) % 1440 + requiredMinutes <= duration;
}
