import { describe, expect, it, vi } from "vitest";
import {
  geocodeAddress,
  geocodeMissingSites,
  type GeocodeSiteStore,
} from "../src/import/nominatim-geocoder";

describe("nominatim geocoder (N3)", () => {
  it("parses coordinates from a mocked Nominatim response", async () => {
    const fetchFn = vi.fn(async () =>
      new Response(JSON.stringify([{ lat: "42.6977082", lon: "23.3218676" }]), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    ) as unknown as typeof fetch;

    const coords = await geocodeAddress("бул. Витоша 1, София", { fetchFn });
    expect(coords).toEqual({ latitude: 42.697708, longitude: 23.321868 });
    expect(fetchFn).toHaveBeenCalledTimes(1);
    const [url, init] = (fetchFn as unknown as ReturnType<typeof vi.fn>).mock.calls[0]!;
    expect(String(url)).toContain("nominatim.openstreetmap.org/search");
    expect(String(url)).toContain("format=json");
    expect((init as RequestInit).headers).toMatchObject({
      "User-Agent": expect.stringContaining("ddcrm"),
    });
  });

  it("returns null on empty results or HTTP errors", async () => {
    const emptyFetch = vi.fn(async () =>
      new Response(JSON.stringify([]), { status: 200 }),
    ) as unknown as typeof fetch;
    expect(await geocodeAddress("Несъществуващ адрес", { fetchFn: emptyFetch })).toBeNull();

    const errorFetch = vi.fn(async () =>
      new Response("rate limited", { status: 429 }),
    ) as unknown as typeof fetch;
    expect(await geocodeAddress("София", { fetchFn: errorFetch })).toBeNull();
  });

  it("geocodes sites missing coordinates and respects 1 req/sec rate limit", async () => {
    const updates: Array<{ id: string; latitude: number; longitude: number }> = [];
    const store: GeocodeSiteStore = {
      site: {
        findMany: vi.fn(async () => [
          { id: "site-1", address: "ул. Граф Игнатиев 1, София" },
          { id: "site-2", address: "Невалиден адрес XYZ" },
          { id: "site-3", address: "бул. България 10, София" },
        ]),
        update: vi.fn(async ({ where, data }) => {
          updates.push({ id: where.id, ...data });
          return { id: where.id };
        }),
      },
    };

    const fetchFn = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.includes("%D0%93%D1%80%D0%B0%D1%84")) {
        return new Response(JSON.stringify([{ lat: "42.691234", lon: "23.325678" }]), {
          status: 200,
        });
      }
      if (url.includes("%D0%91%D1%8A%D0%BB%D0%B3%D0%B0%D1%80%D0%B8%D1%8F")) {
        return new Response(JSON.stringify([{ lat: "42.671111", lon: "23.289999" }]), {
          status: 200,
        });
      }
      return new Response(JSON.stringify([]), { status: 200 });
    }) as unknown as typeof fetch;

    let clock = 10_000;
    const sleeps: number[] = [];
    const sleepFn = vi.fn(async (ms: number) => {
      sleeps.push(ms);
      clock += ms;
    });

    const result = await geocodeMissingSites(store, {
      fetchFn,
      minIntervalMs: 1000,
      sleepFn,
      nowFn: () => {
        clock += 50;
        return clock;
      },
    });

    expect(result).toEqual({ processed: 3, geocoded: 2, failed: 1 });
    expect(updates).toEqual([
      { id: "site-1", latitude: 42.691234, longitude: 23.325678 },
      { id: "site-3", latitude: 42.671111, longitude: 23.289999 },
    ]);
    // 3 sites → 2 sleeps between requests to enforce >= 1000ms spacing
    expect(sleeps).toHaveLength(2);
    expect(sleeps[0]).toBeGreaterThanOrEqual(900);
    expect(sleeps[1]).toBeGreaterThanOrEqual(900);
  });
});
