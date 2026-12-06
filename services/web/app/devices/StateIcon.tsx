import { Check, Clock3, Info, X } from "lucide-react";
import styles from "./devices.module.css";

export type Tone = "good" | "warning" | "danger" | "neutral";
export function updateTone(result: string | null): Tone {
  if (result === "UPDATED") return "good";
  if (!result || result === "ROLLED_BACK") return "warning";
  return "danger";
}
export function StateIcon({ tone }: { tone: Tone }) {
  const Icon = { good: Check, warning: Clock3, danger: X, neutral: Info }[tone];
  return (
    <span aria-hidden="true" className={styles.stateIcon + " " + styles[tone]}>
      <Icon size={15} />
    </span>
  );
}
