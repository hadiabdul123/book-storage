/** Only availability failures can fall back to the already-bound local library. */
export function connectionFailure(error: unknown): boolean {
  const e = error as { name?: string; message?: string; status?: number; code?: string } | null;
  if (!e) return false;
  if (typeof e.status === "number" && e.status >= 400 && e.status < 500)
    return e.status === 408;
  return e.name === "AuthRetryableFetchError" || e.name === "TimeoutError" ||
    e.name === "AbortError" || e.status === 0 || (typeof e.status === "number" && e.status >= 500) ||
    /fetch|load failed|network|timed? ?out|too long|abort|offline|connection/i.test(e.message || "");
}
