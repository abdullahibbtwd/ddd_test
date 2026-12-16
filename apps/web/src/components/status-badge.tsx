import { cva, type VariantProps } from "class-variance-authority";
import { Check } from "lucide-react";
import type { HTMLAttributes } from "react";
import { cn } from "@/lib/utils";

export const STATUS_VARIANTS = ["ok", "warn", "bad", "neutral", "paid", "info"] as const;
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
        // Fully paid: solid dark green + white text + check mark, unmistakable at a glance.
        paid: "bg-paid-bg text-paid-ink ring-paid-bg font-semibold shadow-sm",
        // Issued / awaiting payment.
        info: "bg-info-bg text-info-ink ring-info-ink/20",
      } satisfies Record<StatusVariant, string>,
      size: {
        md: "",
        lg: "gap-2 px-3.5 py-1 text-sm",
      },
    },
    defaultVariants: { variant: "neutral", size: "md" },
  },
);

export interface StatusBadgeProps
  extends HTMLAttributes<HTMLSpanElement>, VariantProps<typeof statusBadgeVariants> {
  variant: StatusVariant;
  /** Render a subtle status indicator dot before the label. */
  dot?: boolean;
}

/** Semantic status pill backed by design tokens. */
export function StatusBadge({
  variant,
  size,
  dot = true,
  className,
  children,
  ...props
}: StatusBadgeProps) {
  return (
    <span
      data-slot="status-badge"
      data-variant={variant}
      className={cn(statusBadgeVariants({ variant, size }), className)}
      {...props}
    >
      {variant === "paid" ? (
        <Check
          className={size === "lg" ? "size-4 shrink-0" : "size-3.5 shrink-0"}
          strokeWidth={3}
          aria-hidden="true"
        />
      ) : dot ? (
        <span
          className="size-1.5 shrink-0 rounded-full bg-current opacity-80"
          aria-hidden="true"
        />
      ) : null}
      {children}
    </span>
  );
}
