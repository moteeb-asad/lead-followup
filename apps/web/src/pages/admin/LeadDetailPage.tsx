import { Link, useParams } from "react-router";
import LeadContact from "@/features/leads/components/lead-detail/LeadContact";
import LeadHeader from "@/features/leads/components/lead-detail/LeadHeader";
import LeadTimeline from "@/features/leads/components/lead-detail/LeadTimeline";
import ReplyForm from "@/features/leads/components/lead-detail/ReplyForm";
import { useLead } from "@/features/leads/hooks/useLead";
import { errorMessage } from "@/lib/error-message";

export default function LeadDetailPage() {
  const { leadId = "" } = useParams();
  const lead = useLead(leadId);

  if (lead.isPending) {
    return (
      <p role="status" className="font-mono text-label text-muted uppercase">
        Loading lead…
      </p>
    );
  }

  // A failed background refetch keeps the lead on screen.
  if (!lead.data) {
    return (
      <div role="alert" className="flex flex-col items-start gap-3">
        <p>
          {errorMessage(
            lead.error,
            "Couldn't load the lead. Try again in a moment.",
            {
              // The API answers 400 to an id that isn't a number.
              400: "Lead not found.",
              401: "Your session ended. Log in again.",
              404: "Lead not found.",
            },
          )}
        </p>
        <button
          type="button"
          onClick={() => void lead.refetch()}
          className="inline-flex h-11 items-center border border-ink bg-card px-4 text-sm font-semibold hover:bg-paper-2"
        >
          Try again
        </button>
        <Link to="/admin/leads" className="underline underline-offset-4">
          All leads
        </Link>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-8">
      <LeadHeader key={lead.data.lead.id} lead={lead.data.lead} />
      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-12">
        <LeadContact />
        <LeadTimeline />
        <ReplyForm />
      </div>
    </div>
  );
}
