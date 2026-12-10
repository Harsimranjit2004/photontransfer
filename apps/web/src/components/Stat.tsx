import type { ReactNode } from "react";

export function Stat({ label, value, unit, testId }: { label: string; value: ReactNode; unit?: string; testId?: string }) {
  return (
    <div className="stat">
      <dt>{label}</dt>
      <dd data-testid={testId}>
        {value}
        {unit ? <small> {unit}</small> : null}
      </dd>
    </div>
  );
}

export function Meter({ value, kind, label }: { value: number; kind?: "ok" | "est"; label: string }) {
  const pct = Math.max(0, Math.min(100, value * 100));
  return (
    <div className={`meter ${kind ?? ""}`} role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(pct)} aria-label={label}>
      <i style={{ width: `${pct}%` }} />
    </div>
  );
}
