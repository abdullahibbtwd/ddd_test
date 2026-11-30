import type { HTMLAttributes } from "react";
import { cn } from "@/lib/utils";

export function Skeleton({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      aria-hidden="true"
      className={cn("animate-pulse rounded-md bg-surface-subtle", className)}
      {...props}
    />
  );
}

/** Framed skeleton matching the Table component geometry. */
export function TableSkeleton({
  rows = 6,
  cols = 5,
  label,
}: {
  rows?: number;
  cols?: number;
  label?: string;
}) {
  return (
    <div
      aria-busy="true"
      aria-label={label}
      className="w-full overflow-hidden rounded-xl border border-border/90 bg-surface shadow-card"
    >
      <div className="flex items-center gap-4 border-b border-border bg-bg px-4 py-3">
        {Array.from({ length: cols }).map((_, i) => (
          <Skeleton
            key={i}
            className={cn("h-3", i === 0 ? "w-32" : "w-20", i === cols - 1 && "ml-auto")}
          />
        ))}
      </div>
      <div className="divide-y divide-border/70">
        {Array.from({ length: rows }).map((_, r) => (
          <div key={r} className="flex items-center gap-4 px-4 py-3.5">
            {Array.from({ length: cols }).map((_, c) => (
              <Skeleton
                key={c}
                className={cn(
                  "h-3.5",
                  c === 0 ? "w-40" : "w-24",
                  c === cols - 1 && "ml-auto w-16 rounded-full",
                )}
              />
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}
