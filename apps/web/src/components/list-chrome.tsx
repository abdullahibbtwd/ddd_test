import { Plus, Search } from "lucide-react";
import type { HTMLAttributes, InputHTMLAttributes, ReactNode } from "react";
import { cn } from "@/lib/utils";
import { Button, type ButtonProps } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

/** Shared control height/radius for list filter toolbars. */
export const listFilterControlClass =
  "h-9 rounded-lg border-border bg-surface text-sm shadow-none focus-visible:border-accent focus-visible:outline-accent";

export function SoftPill({
  children,
  className,
  ...props
}: HTMLAttributes<HTMLSpanElement>) {
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-md bg-surface-subtle px-2 py-0.5 text-xs font-medium text-ink-secondary ring-1 ring-inset ring-border/70",
        className,
      )}
      {...props}
    >
      {children}
    </span>
  );
}

export function ListToolbar({
  className,
  children,
  ...props
}: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        "mb-4 flex flex-col gap-2.5 rounded-xl border border-border/80 bg-surface p-3 shadow-card sm:flex-row sm:flex-wrap sm:items-center",
        className,
      )}
      {...props}
    >
      {children}
    </div>
  );
}

export function ListSearchInput({
  className,
  ...props
}: InputHTMLAttributes<HTMLInputElement>) {
  return (
    <div className={cn("relative min-w-0 flex-1 sm:min-w-[16rem]")}>
      <Search
        className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-ink-faint"
        aria-hidden="true"
      />
      <Input {...props} className={cn(listFilterControlClass, "pl-9", className)} />
    </div>
  );
}

export function PrimaryNewButton({
  children,
  className,
  ...props
}: ButtonProps & { children: ReactNode }) {
  return (
    <Button
      className={cn("h-9 rounded-lg px-3.5 text-sm font-medium", className)}
      {...props}
    >
      <Plus className="size-4" aria-hidden="true" />
      {children}
    </Button>
  );
}

/** Desktop table + mobile card stack switcher. */
export function ResponsiveList({
  table,
  cards,
}: {
  table: ReactNode;
  cards: ReactNode;
}) {
  return (
    <>
      <div className="hidden md:block">{table}</div>
      <div className="md:hidden">{cards}</div>
    </>
  );
}

export function MobileListCard({
  children,
  className,
  ...props
}: HTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type="button"
      className={cn(
        "w-full cursor-pointer rounded-xl border border-border/90 bg-surface p-4 text-left shadow-card",
        "transition-all duration-150 hover:border-accent/35 hover:shadow-card-hover active:scale-[0.99]",
        className,
      )}
      {...props}
    >
      {children}
    </button>
  );
}
