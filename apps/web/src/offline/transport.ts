import { apiFetchQuiet, isApiRequestError } from "@/api/mutator";
import { SyncHttpError, SyncNetworkError, type SyncTransport } from "./sync-engine";
import type { QueueItem, QueueResult } from "./queue-types";

type Envelope<T> = { data: T; status: number };

async function post<T>(url: string, body: object): Promise<T> {
  try {
    const res = await apiFetchQuiet<Envelope<T>>(url, {
      method: "POST",
      body: JSON.stringify(body),
    });
    return res.data;
  } catch (error) {
    if (isApiRequestError(error)) {
      if (error.status === 0) throw new SyncNetworkError(error.message);
      throw new SyncHttpError(error.status, error.code, error.message);
    }
    throw error;
  }
}

/**
 * Replays a queued item through the existing create endpoints. The item id is
 * sent as `clientMutationId`, so a retry after a lost response is harmless.
 */
export const httpTransport: SyncTransport = {
  async send(item: QueueItem, visitId: string | null): Promise<QueueResult> {
    const clientMutationId = item.id;
    switch (item.type) {
      case "visit": {
        const visit = await post<{ id: string }>("/api/visits", {
          ...item.payload.body,
          clientMutationId,
        });
        return { id: visit.id };
      }
      case "visit_product": {
        const row = await post<{ id: string }>(`/api/visits/${visitId}/products`, {
          ...item.payload.body,
          clientMutationId,
        });
        return { id: row.id };
      }
      case "point_checks": {
        await post(`/api/visits/${visitId}/point-checks/batch`, {
          ...item.payload.body,
          clientMutationId,
        });
        return { id: visitId! };
      }
      case "draft_invoice": {
        const issued = await post<{ invoiceId: string; number: string }>(
          `/api/visits/${visitId}/issue-invoice`,
          { clientMutationId },
        );
        return { id: issued.invoiceId, number: issued.number };
      }
      case "cash_payment": {
        const payment = await post<{ id: string }>(`/api/visits/${visitId}/payments`, {
          ...item.payload.body,
          clientMutationId,
        });
        return { id: payment.id };
      }
    }
  },
};
