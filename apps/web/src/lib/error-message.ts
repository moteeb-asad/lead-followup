import { ApiError } from "./api";

// A 4xx message from the API is written for the user. `overrides` replaces it
// for a status where this screen needs other words.
export function errorMessage(
  error: Error,
  fallback: string,
  overrides: Partial<Record<number | "timeout", string>> = {},
) {
  if (error instanceof ApiError && error.status < 500) {
    return overrides[error.status] ?? error.message;
  }
  if (error.name === "TimeoutError") return overrides.timeout ?? fallback;
  return fallback;
}
