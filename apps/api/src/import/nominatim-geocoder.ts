/**
 * OpenStreetMap Nominatim geocoding helper for site addresses (N3).
 *
 * Nominatim Usage Policy requires:
 * - A descriptive User-Agent header
 * - At most 1 request per second (default minIntervalMs = 1100)
 */

export type GeocodeCoords = {
  latitude: number;
  longitude: number;
};

export type GeocodeOptions = {
  fetchFn?: typeof fetch;
  userAgent?: string;
  endpoint?: string;
  countryCode?: string;
};

export type GeocodeMissingSitesOptions = GeocodeOptions & {
  /** Minimum delay between Nominatim requests in ms (default: 1100ms for 1 req/sec). */
  minIntervalMs?: number;
  /** Optional sleep function override for deterministic tests. */
  sleepFn?: (ms: number) => Promise<void>;
  /** Optional clock override for deterministic tests. */
  nowFn?: () => number;
  /** Optional batchId filter to only geocode sites from a specific import batch. */
  batchId?: string;
  /** Optional limit on number of sites to process. */
  limit?: number;
  /** Optional progress callback. */
  onProgress?: (info: { index: number; total: number; siteId: string; matched: boolean }) => void;
};

export type GeocodeBatchResult = {
  processed: number;
  geocoded: number;
  failed: number;
};

const DEFAULT_ENDPOINT = "https://nominatim.openstreetmap.org/search";
const DEFAULT_USER_AGENT = "ddcrm-import/1.0 (https://ddcrm.local)";
const DEFAULT_MIN_INTERVAL_MS = 1100;

const defaultSleep = (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });

/**
 * Query OpenStreetMap Nominatim for a single address.
 * Returns `{ latitude, longitude }` or `null` when not found / on error.
 */
export async function geocodeAddress(
  address: string,
  options: GeocodeOptions = {},
): Promise<GeocodeCoords | null> {
  const query = address.trim();
  if (!query) return null;

  const fetchFn = options.fetchFn ?? fetch;
  const endpoint = options.endpoint ?? DEFAULT_ENDPOINT;
  const userAgent = options.userAgent ?? DEFAULT_USER_AGENT;
  const countryCode = options.countryCode ?? "bg";

  const params = new URLSearchParams({
    q: query,
    format: "json",
    limit: "1",
  });
  if (countryCode) {
    params.set("countrycodes", countryCode);
  }

  let response: Response;
  try {
    response = await fetchFn(`${endpoint}?${params.toString()}`, {
      method: "GET",
      headers: {
        Accept: "application/json",
        "User-Agent": userAgent,
      },
    });
  } catch {
    return null;
  }

  if (!response.ok) return null;

  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    return null;
  }

  if (!Array.isArray(payload) || payload.length === 0) return null;
  const first = payload[0] as { lat?: string | number; lon?: string | number };
  const latitude = Number(first.lat);
  const longitude = Number(first.lon);
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
  if (latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180) return null;

  return {
    latitude: Number(latitude.toFixed(6)),
    longitude: Number(longitude.toFixed(6)),
  };
}

export type GeocodeSiteStore = {
  site: {
    findMany: (args: {
      where: {
        OR: Array<{ latitude: null } | { longitude: null }>;
        importBatchId?: string;
      };
      select: { id: true; address: true };
      orderBy?: { createdAt: "asc" };
      take?: number;
    }) => Promise<Array<{ id: string; address: string }>>;
    update: (args: {
      where: { id: string };
      data: { latitude: number; longitude: number };
    }) => Promise<unknown>;
  };
};

/**
 * Geocode every site missing latitude or longitude using Nominatim,
 * strictly enforcing the 1 req/sec rate limit between requests.
 */
export async function geocodeMissingSites(
  prisma: GeocodeSiteStore,
  options: GeocodeMissingSitesOptions = {},
): Promise<GeocodeBatchResult> {
  const minIntervalMs = options.minIntervalMs ?? DEFAULT_MIN_INTERVAL_MS;
  const sleepFn = options.sleepFn ?? defaultSleep;
  const nowFn = options.nowFn ?? Date.now;

  const sites = await prisma.site.findMany({
    where: {
      OR: [{ latitude: null }, { longitude: null }],
      ...(options.batchId ? { importBatchId: options.batchId } : {}),
    },
    select: { id: true, address: true },
    orderBy: { createdAt: "asc" },
    ...(options.limit ? { take: options.limit } : {}),
  });

  let processed = 0;
  let geocoded = 0;
  let failed = 0;
  let lastRequestAt: number | null = null;

  for (let i = 0; i < sites.length; i += 1) {
    const site = sites[i]!;
    if (lastRequestAt !== null && minIntervalMs > 0) {
      const elapsed = nowFn() - lastRequestAt;
      const waitMs = minIntervalMs - elapsed;
      if (waitMs > 0) {
        await sleepFn(waitMs);
      }
    }

    lastRequestAt = nowFn();
    const coords = await geocodeAddress(site.address, options);
    processed += 1;

    if (coords) {
      await prisma.site.update({
        where: { id: site.id },
        data: {
          latitude: coords.latitude,
          longitude: coords.longitude,
        },
      });
      geocoded += 1;
    } else {
      failed += 1;
    }

    options.onProgress?.({
      index: i + 1,
      total: sites.length,
      siteId: site.id,
      matched: coords !== null,
    });
  }

  return { processed, geocoded, failed };
}
