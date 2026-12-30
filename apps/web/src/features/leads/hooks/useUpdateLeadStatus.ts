import { useMutation, useQueryClient } from "@tanstack/react-query";
import { updateLeadStatus } from "../api";
import type { LeadStatus } from "../types";

export function useUpdateLeadStatus(id: string) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({ from, status }: { from: LeadStatus; status: LeadStatus }) =>
      updateLeadStatus(id, from, status),
    // Also after an error: a 409 means the lead on screen is out of date.
    onSettled: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: ["lead", id] }),
        queryClient.invalidateQueries({ queryKey: ["leads"] }),
      ]),
  });
}
