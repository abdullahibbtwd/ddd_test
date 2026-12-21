import { useMonitoringControllerListPoints } from "@/api/generated/monitoring/monitoring";
import { useProductsControllerList } from "@/api/generated/products/products";

/** Same params as the visit products panel, so both share one cache entry. */
export const PRODUCT_PICKER_PARAMS = {
  page: 1,
  pageSize: 100,
  archived: "false",
} as const;
export const ACTIVE_POINTS_PARAMS = { page: 1, pageSize: 100, active: "true" } as const;

/**
 * Pickers needed for offline field work. Loaded while online when a visit form
 * opens and kept in memory for the session (no gc), so they still work after
 * the connection drops.
 */
export function useOfflineReferenceData(siteId: string) {
  const products = useProductsControllerList(PRODUCT_PICKER_PARAMS, {
    query: { gcTime: Infinity },
  });
  const points = useMonitoringControllerListPoints(siteId, ACTIVE_POINTS_PARAMS, {
    query: { gcTime: Infinity, enabled: siteId !== "" },
  });
  return {
    products: products.data?.data.items ?? [],
    points: points.data?.data.items ?? [],
  };
}
