import { Link } from "react-router";
import { errorMessage } from "@/lib/error-message";
import { formatReceived } from "../../formatReceived";
import { useUpdateLeadStatus } from "../../hooks/useUpdateLeadStatus";
import { leadStatuses, type LeadDetail, type LeadStatus } from "../../types";
import SourceBadge from "../SourceBadge";

const labels: Record<LeadStatus, string> = {
  new: "New",
  contacted: "Contacted",
  won: "Won",
  lost: "Lost",
};

// Back link, the lead's name and tags, and the status picker.
export default function LeadHeader({ lead }: { lead: LeadDetail }) {
  const update = useUpdateLeadStatus(lead.id);

  function change(status: LeadStatus) {
    // won and lost can't be undone.
    const final = status === "won" || status === "lost";
    if (final && !window.confirm(`Mark as ${labels[status]}? This is final.`)) {
      return;
    }
    update.mutate({ from: lead.status, status });
  }

  return (
    <>
      <Link
        to="/admin/leads"
        className="inline-flex w-fit items-center gap-2 font-mono text-label text-ink-2 uppercase hover:text-ink"
      >
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.25"
          strokeLinecap="square"
          className="size-3.5"
          aria-hidden="true"
        >
          <path d="M20 12H5" />
          <path d="M11 6l-6 6 6 6" />
        </svg>
        All leads
      </Link>

      <header className="flex flex-wrap items-end justify-between gap-6 border-b-2 border-ink pb-6">
        <div className="min-w-0">
          <p className="font-mono text-label text-muted uppercase">
            Lead L-{lead.id} · Received {formatReceived(lead.createdAt)}
          </p>
          <h1 className="mt-1 text-4xl font-extrabold font-stretch-expanded tracking-tight">
            {lead.name}
          </h1>
          <p className="mt-3 flex flex-wrap gap-2">
            {lead.service && (
              <span className="inline-flex h-6 items-center border border-line px-2 font-mono text-label text-ink-2 uppercase">
                {lead.service}
              </span>
            )}
            <SourceBadge source={lead.source} />
          </p>
        </div>
        <div className="flex flex-col gap-2">
          <p
            id="status-label"
            className="font-mono text-label text-muted uppercase"
          >
            Status
          </p>
          <div
            role="group"
            aria-labelledby="status-label"
            className="inline-flex flex-wrap border-2 border-ink bg-card"
          >
            {leadStatuses.map((status, i) => {
              const selected = status === lead.status;
              const allowed = lead.allowedStatuses.includes(status);
              return (
                <button
                  key={status}
                  type="button"
                  aria-pressed={selected}
                  disabled={!allowed || update.isPending}
                  onClick={() => change(status)}
                  className={`inline-flex h-11 items-center gap-2 px-4 text-sm font-semibold ${
                    i > 0 ? "border-l-2 border-ink" : ""
                  } ${
                    selected
                      ? "bg-ink text-paper"
                      : "enabled:hover:bg-paper-2 disabled:cursor-not-allowed disabled:text-muted"
                  }`}
                >
                  {selected && (
                    <svg
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2.5"
                      strokeLinecap="square"
                      className="size-3.5 text-signal"
                      aria-hidden="true"
                    >
                      <path d="M5 12.5 10 17l9-10" />
                    </svg>
                  )}
                  {labels[status]}
                </button>
              );
            })}
          </div>
          {update.isError && (
            <p role="alert" className="max-w-xs text-sm text-alert">
              {errorMessage(
                update.error,
                "Couldn't change the status. Try again in a moment.",
                { 401: "Your session ended. Log in again." },
              )}
            </p>
          )}
        </div>
      </header>
    </>
  );
}
