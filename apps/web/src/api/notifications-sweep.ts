import { apiFetch } from "./mutator";

type ApiResult<T> = { data: T; status: number; headers: Headers };

/** Response of `POST /api/notifications/sweep` (ADMIN only). */
export type NotificationSweepResult = {
  /** Total notifications created by this run. */
  created: number;
  /** Created notifications per NotificationKind (optional, may be omitted by the API). */
  byKind?: Record<string, number>;
  /** E-mails enqueued by this run. */
  emails: number;
};

/**
 * Manual trigger for the daily notification sweep.
 *
 * `noEmail` (Task 24, parking 2) creates the bell rows but enqueues no e-mails — safe for
 * QA / demo data. Maps to `POST /api/notifications/sweep?noEmail=true`.
 */
export async function runNotificationSweep(options?: { noEmail?: boolean }) {
  const query = options?.noEmail ? "?noEmail=true" : "";
  return apiFetch<ApiResult<NotificationSweepResult>>(`/api/notifications/sweep${query}`, {
    method: "POST",
  });
}
