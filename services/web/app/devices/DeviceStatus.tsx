import {
  DoorClosed,
  DoorOpen,
  Zap,
  Wifi,
  WifiOff,
  type LucideIcon,
} from "lucide-react";
import type { Device } from "./device-model";
import styles from "./devices.module.css";

type Reading = [
  string,
  string,
  LucideIcon,
  "good" | "danger" | "warning" | "neutral",
];
export function deviceReadings(
  device: Device,
  disconnected: boolean,
): Reading[] {
  const prefix = disconnected ? "Last reported " : "";
  const reading = (value: string) => prefix ? prefix + value.toLowerCase() : value;
  return [
    device.online
      ? ["Connection", reading("Online"), Wifi, disconnected ? "neutral" : "good"]
      : ["Connection", disconnected ? "No fresh heartbeat" : "Offline", WifiOff, disconnected ? "neutral" : "danger"],
    !(device.doorFresh ?? device.online) || !["OPEN", "CLOSED"].includes(device.doorState)
      ? ["Door", "Unknown", DoorClosed, "neutral"]
      : device.doorState === "OPEN"
        ? ["Door", reading("Open"), DoorOpen, "danger"]
        : ["Door", reading("Closed"), DoorClosed, "good"],
    !device.online || device.outputFresh === false || !["ACTIVE", "INACTIVE"].includes(device.outputState)
      ? ["Solenoid", "Unknown", Zap, "neutral"]
      : device.outputState === "ACTIVE"
        ? ["Solenoid", reading("Energized"), Zap, "warning"]
        : ["Solenoid", reading("Inactive"), Zap, "neutral"],
  ];
}

export default function DeviceStatus({
  device,
  disconnected,
  large = false,
}: {
  device: Device;
  disconnected: boolean;
  large?: boolean;
}) {
  const readings = deviceReadings(device, disconnected);
  return (
    <dl className={large ? styles.largeReadings : styles.readings}>
      {readings.map(([label, value, Icon, tone]) => (
        <div
          key={label}
          className={styles.reading}
          tabIndex={label === "Solenoid" && large ? 0 : undefined}
          aria-description={label === "Solenoid" ? "Device-reported GPIO output. Coil current and latch position are unverified." : undefined}
          title={
            label === "Solenoid"
              ? "Device-reported GPIO output. Coil current and latch position are unverified."
              : undefined
          }
        >
          <dt>
            <Icon aria-hidden="true" className={styles[tone]} />
            <span>{label}</span>
          </dt>
          <dd
            className={
              label === "Solenoid" || value === "Unknown"
                ? styles[tone]
                : undefined
            }
          >
            {value}
          </dd>
        </div>
      ))}
    </dl>
  );
}
