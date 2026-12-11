import type { Device } from "./device-model";

export function ageDevices(data: Device[], elapsed: number) {
  let nextExpiry = Infinity;
  const devices = data.map(device => {
    const { snapshotAtMs, freshnessMs } = device;
    if (snapshotAtMs === undefined || freshnessMs === undefined) return device;
    const expiryOffset = freshnessMs - snapshotAtMs - elapsed;

    function fresh(stamp: string | null, wasFresh: boolean) {
      if (!stamp || !wasFresh) return false;
      const remaining = Date.parse(stamp) + expiryOffset;
      if (remaining > 0) nextExpiry = Math.min(nextExpiry, remaining);
      return remaining > 0;
    }

    const online = fresh(device.lastSeen, device.online);
    const doorFresh = fresh(device.doorObservedAt ?? device.lastSeen, !!device.doorFresh);
    const outputFresh = fresh(device.outputObservedAt ?? device.lastSeen, device.outputFresh ?? device.online);
    if (online === device.online && doorFresh === device.doorFresh &&
        outputFresh === (device.outputFresh ?? device.online)) return device;
    return {
      ...device, online, doorFresh, outputFresh,
      unlock: {
        ...device.unlock, allowed: false,
        blockedReason: !online ? "Heartbeat expired" : !doorFresh ? "Door observation expired" : "Output observation expired",
      },
    };
  });
  return { devices, nextExpiry };
}
