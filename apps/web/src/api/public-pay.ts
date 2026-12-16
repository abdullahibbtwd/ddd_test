import type { PaymentLinkResult, PublicPaySummary } from "@ddcrm/shared";

/**
 * Public pay page API (no login, no cookies needed). Plain `fetch` on purpose:
 * `apiFetch` would pop error toasts and try to refresh / redirect to /login.
 */
export class PublicPayError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
    this.name = "PublicPayError";
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    ...init,
    headers: {
      Accept: "application/json",
      ...(init?.body ? { "Content-Type": "application/json" } : {}),
    },
  });
  if (!response.ok) {
    throw new PublicPayError(response.status, `HTTP ${response.status}`);
  }
  return (await response.json()) as T;
}

export function fetchPaySummary(token: string): Promise<PublicPaySummary> {
  return request(`/api/pay/${encodeURIComponent(token)}`);
}

export function startPayCheckout(token: string): Promise<PaymentLinkResult> {
  return request(`/api/pay/${encodeURIComponent(token)}/checkout`, {
    method: "POST",
    body: "{}",
  });
}
