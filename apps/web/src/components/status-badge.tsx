import { cva, type VariantProps } from "class-variance-authority";
import type { HTMLAttributes } from "react";
import { cn } from "@/lib/utils";

export const STATUS_VARIANTS = ["ok", "warn", "bad", "neutral"] as const;
export type StatusVariant = (typeof STATUS_VARIANTS)[number];

const statusBadgeVariants = cva(
  "inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium whitespace-nowrap ring-1 ring-inset",
  {
    variants: {
      variant: {
        ok: "bg-ok-bg text-ok-ink ring-ok-ink/15",
        warn: "bg-warn-bg text-warn-ink ring-warn-ink/15",
        bad: "bg-bad-bg text-bad-ink ring-bad-ink/15",
        neutral: "bg-neutral-bg text-neutral-ink ring-neutral-ink/15",
      } satisfies Record<StatusVariant, string>,
    },
    defaultVariants: { variant: "neutral" },
  },
);

export interface StatusBadgeProps
  extends HTMLAttributes<HTMLSpanElement>,
    VariantProps<typeof statusBadgeVariants> {
  variant: StatusVariant;
  /** Render a subtle status indicator dot before the label. */
  dot?: boolean;
}

/** Semantic status pill backed by design tokens. */
export function StatusBadge({
  variant,
  dot = true,
  className,
  children,
  ...props
}: StatusBadgeProps) {
  return (
    <span
      data-slot="status-badge"
      data-variant={variant}
      className={cn(statusBadgeVariants({ variant }), className)}
      {...props}
    >
      {dot ? (
        <span
          className="size-1.5 shrink-0 rounded-full bg-current opacity-80"
          aria-hidden="true"
        />
      ) : null}
      {children}
    </span>
  );
}
