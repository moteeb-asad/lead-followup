import type { LeadUrgency } from "../types";

const styles: Record<
  LeadUrgency,
  { label: string; badge: string; dot: string }
> = {
  urgent: {
    label: "Urgent",
    badge: "bg-alert-soft text-alert",
    dot: "bg-alert",
  },
  soon: { label: "Soon", badge: "bg-signal-soft text-ink", dot: "bg-ink" },
  routine: {
    label: "Routine",
    badge: "border border-line text-muted",
    dot: "bg-muted",
  },
};

// A suggested urgency for a lead. The label is always written out, so the
// colour is never the only signal. A lead nobody has rated shows "Not rated".
export default function UrgencyBadge({
  urgency,
}: {
  urgency: LeadUrgency | null | undefined;
}) {
  if (!urgency) {
    return (
      <span className="font-mono text-label text-muted uppercase">
        Not rated
      </span>
    );
  }

  const style = styles[urgency];
  return (
    <span
      className={`inline-flex h-6 items-center gap-1.5 px-2 font-mono text-label uppercase ${style.badge}`}
    >
      <span className={`size-1.5 ${style.dot}`} aria-hidden="true" />
      {style.label}
    </span>
  );
}
