import type {
  ImportBatchSummary,
  ImportReviewListResponse,
  ResolveImportReviewBody,
  ResolveImportReviewResponse,
} from "@ddcrm/shared";
import { API_BASE_URL, apiFetch, mapErrorResponse } from "./mutator";

type ApiResult<T> = { data: T; status: number; headers: Headers };

/** `POST /api/import/rambo/dry-run` — multipart field `file`. */
export async function dryRunRamboImport(file: File) {
  const body = new FormData();
  body.append("file", file);
  return apiFetch<ApiResult<ImportBatchSummary>>("/api/import/rambo/dry-run", {
    method: "POST",
    body,
  });
}

/** `GET /api/import/rambo/latest` */
export async function getLatestRamboImport() {
  return apiFetch<ApiResult<ImportBatchSummary>>("/api/import/rambo/latest");
}

/** `GET /api/import/rambo/:batchId` */
export async function getRamboImportSummary(batchId: string) {
  return apiFetch<ApiResult<ImportBatchSummary>>(`/api/import/rambo/${batchId}`);
}

/** `POST /api/import/rambo/:batchId/commit` */
export async function commitRamboImport(batchId: string) {
  return apiFetch<ApiResult<ImportBatchSummary>>(`/api/import/rambo/${batchId}/commit`, {
    method: "POST",
  });
}

/** `POST /api/import/rambo/:batchId/rollback` */
export async function rollbackRamboImport(batchId: string) {
  return apiFetch<ApiResult<ImportBatchSummary>>(`/api/import/rambo/${batchId}/rollback`, {
    method: "POST",
  });
}

/**
 * `GET /api/import/rambo/:batchId/review.csv` — blob download (not JSON).
 * Triggers a browser file save via an object URL.
 */
export async function downloadRamboReviewCsv(batchId: string): Promise<void> {
  const response = await fetch(`${API_BASE_URL}/api/import/rambo/${batchId}/review.csv`, {
    method: "GET",
    credentials: "include",
    headers: { Accept: "text/csv" },
  });

  if (!response.ok) {
    let body: unknown;
    try {
      body = await response.json();
    } catch {
      body = undefined;
    }
    throw mapErrorResponse(response.status, body);
  }

  const blob = await response.blob();
  const disposition = response.headers.get("Content-Disposition");
  const match = disposition?.match(/filename="?([^"]+)"?/i);
  const filename = match?.[1] ?? `import-review-${batchId}.csv`;

  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.rel = "noopener";
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

/** `GET /api/import/review` — MANUAL_REQUIRED rows only. */
export async function listImportReview() {
  return apiFetch<ApiResult<ImportReviewListResponse>>("/api/import/review");
}

/** `POST /api/import/review/:id/resolve` */
export async function resolveImportReview(id: string, body: ResolveImportReviewBody) {
  return apiFetch<ApiResult<ResolveImportReviewResponse>>(`/api/import/review/${id}/resolve`, {
    method: "POST",
    body: JSON.stringify(body),
  });
}
