import type {
  BulkCreateSubscriptionsBody,
  BulkCreateSubscriptionsResponse,
} from "@ddcrm/shared";
import { apiFetch } from "./mutator";

type ApiResult<T> = { data: T; status: number; headers: Headers };

/** `POST /api/subscriptions/bulk` */
export async function bulkCreateSubscriptions(body: BulkCreateSubscriptionsBody) {
  return apiFetch<ApiResult<BulkCreateSubscriptionsResponse>>("/api/subscriptions/bulk", {
    method: "POST",
    body: JSON.stringify(body),
  });
}
