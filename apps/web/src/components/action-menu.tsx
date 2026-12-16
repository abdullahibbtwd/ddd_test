import { Slot } from "@radix-ui/react-slot";
import { ChevronDown } from "lucide-react";
import {
  createContext,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  type ComponentProps,
  type KeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

const CloseContext = createContext<() => void>(() => {});

/**
 * Small button-triggered menu for grouping related page actions (hand-rolled,
 * same pattern as the shell user menu). Closes on outside click, Escape and
 * item selection; Up/Down/Home/End move between items.
 */
export function ActionMenu({
  label,
  variant = "secondary",
  align = "right",
  triggerTestId,
  children,
}: {
  label: ReactNode;
  variant?: ComponentProps<typeof Button>["variant"];
  align?: "left" | "right";
  triggerTestId?: string;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuId = useId();

  useEffect(() => {
    if (!open) return;
    function onPointerDown(event: MouseEvent) {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    }
    function onKeyDown(event: globalThis.KeyboardEvent) {
      if (event.key === "Escape") {
        setOpen(false);
        triggerRef.current?.focus();
      }
    }
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  function items(): HTMLElement[] {
    return Array.from(
      menuRef.current?.querySelectorAll<HTMLElement>(
        '[role="menuitem"]:not([aria-disabled="true"])',
      ) ?? [],
    );
  }

  function onMenuKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const list = items();
    if (list.length === 0) return;
    const index = list.indexOf(document.activeElement as HTMLElement);
    let next: number | null = null;
    if (event.key === "ArrowDown") next = (index + 1) % list.length;
    else if (event.key === "ArrowUp") next = (index - 1 + list.length) % list.length;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = list.length - 1;
    if (next !== null) {
      event.preventDefault();
      list[next]?.focus();
    }
  }

  return (
    <div ref={rootRef} className="relative">
      <Button
        ref={triggerRef}
        type="button"
        variant={variant}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        data-testid={triggerTestId}
        onClick={() => setOpen((v) => !v)}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown" && !open) {
            event.preventDefault();
            setOpen(true);
            requestAnimationFrame(() => items()[0]?.focus());
          }
        }}
      >
        {label}
        <ChevronDown
          className={cn("size-4 shrink-0 transition-transform", open && "rotate-180")}
          aria-hidden="true"
        />
      </Button>
      {open ? (
        <CloseContext.Provider value={() => setOpen(false)}>
          <div
            ref={menuRef}
            id={menuId}
            role="menu"
            onKeyDown={onMenuKeyDown}
            className={cn(
              "absolute top-full z-50 mt-2 min-w-56 overflow-hidden rounded-xl border border-border bg-surface p-1",
              "shadow-overlay",
              align === "right" ? "right-0" : "left-0",
            )}
          >
            {children}
          </div>
        </CloseContext.Provider>
      ) : null}
    </div>
  );
}

const itemClassName = cn(
  "flex w-full cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-sm text-ink no-underline",
  "hover:bg-bg hover:text-ink hover:no-underline focus-visible:bg-bg focus-visible:outline-none",
  "aria-disabled:pointer-events-none aria-disabled:opacity-50",
);

/**
 * A menu entry. Renders a `<button>`, or with `asChild` the given element (e.g. a
 * router `<Link>` or an `<a download>`), which receives the menu-item role/styles.
 */
export function ActionMenuItem({
  asChild,
  tone = "default",
  className,
  onSelect,
  onClick,
  ...props
}: Omit<ComponentProps<"button">, "type"> & {
  asChild?: boolean;
  tone?: "default" | "danger";
  onSelect?: () => void;
}) {
  const close = useContext(CloseContext);
  const Comp = asChild ? Slot : "button";
  return (
    <Comp
      role="menuitem"
      {...(asChild ? {} : { type: "button" as const })}
      className={cn(
        itemClassName,
        tone === "danger" && "text-bad-ink hover:bg-bad-bg hover:text-bad-ink",
        className,
      )}
      onClick={(event: ReactMouseEvent<HTMLButtonElement>) => {
        onClick?.(event);
        onSelect?.();
        close();
      }}
      {...props}
    />
  );
}

export function ActionMenuSeparator() {
  return <div role="separator" className="my-1 h-px bg-border/70" />;
}
