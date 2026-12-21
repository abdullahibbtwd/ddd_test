import { useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { isOnline, onQueueSynced, purgeSynced, refreshQueue, syncNow } from "./offline-queue";

/**
 * Automatic sync without the Background Sync API (Chromium-only): replay the
 * queue on app start when online, and whenever the browser comes back online.
 */
export function useAutoSync(userId: string) {
  const queryClient = useQueryClient();

  useEffect(() => onQueueSynced(() => queryClient.invalidateQueries()), [queryClient]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        await purgeSynced(userId);
        const items = await refreshQueue();
        const waiting = items.some(
          (item) =>
            item.userId === userId &&
            (item.status === "pending" || item.status === "syncing"),
        );
        if (!cancelled && waiting && isOnline()) await syncNow(userId);
      } catch {
        // IndexedDB unavailable (e.g. locked-down private mode): offline queue stays off.
      }
    })();

    const onOnline = () => void syncNow(userId);
    window.addEventListener("online", onOnline);
    return () => {
      cancelled = true;
      window.removeEventListener("online", onOnline);
    };
  }, [userId]);
}
