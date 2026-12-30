import { useQuery } from "@tanstack/react-query";
import { ApiError } from "@/lib/api";
import { getLead } from "../api";

export function useLead(id: string) {
  return useQuery({
    queryKey: ["lead", id],
    queryFn: ({ signal }) => getLead(id, signal),
    staleTime: 0,
    retry: (count, error) =>
      !(error instanceof ApiError && error.status < 500) && count < 1,
  });
}
