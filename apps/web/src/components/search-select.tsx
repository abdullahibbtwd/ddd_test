import { Search, X } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

export type SearchSelectOption = {
  id: string;
  label: string;
  sublabel?: string | null;
};

export type SearchSelectProps = {
  value: string | null;
  displayLabel?: string;
  onChange: (id: string | null, option: SearchSelectOption | null) => void;
  onSearch: (query: string) => void;
  options: SearchSelectOption[];
  placeholder?: string;
  loading?: boolean;
  disabled?: boolean;
  emptyMessage?: string;
  className?: string;
};

/** Lightweight searchable pick list with rounded popover and clear action. */
export function SearchSelect({
  value,
  displayLabel,
  onChange,
  onSearch,
  options,
  placeholder,
  loading,
  disabled,
  emptyMessage,
  className,
}: SearchSelectProps) {
  const listId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");

  useEffect(() => {
    if (!open) return;
    const handle = window.setTimeout(() => onSearch(query), 250);
    return () => window.clearTimeout(handle);
  }, [query, open, onSearch]);

  useEffect(() => {
    function onDoc(e: MouseEvent) {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, []);

  const shown = value && displayLabel ? displayLabel : query;

  return (
    <div ref={rootRef} className={cn("relative", className)}>
      <div className="relative">
        <Search
          className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-ink-faint"
          aria-hidden="true"
        />
        <Input
          role="combobox"
          aria-expanded={open}
          aria-controls={listId}
          disabled={disabled}
          placeholder={placeholder}
          value={open || !value ? query : shown}
          className={cn("pl-9", value && !disabled && "pr-8")}
          onFocus={() => {
            setOpen(true);
            if (value && displayLabel) setQuery("");
          }}
          onChange={(e) => {
            setQuery(e.target.value);
            if (value) onChange(null, null);
            setOpen(true);
          }}
        />
        {value && !disabled ? (
          <button
            type="button"
            onClick={() => {
              onChange(null, null);
              setQuery("");
            }}
            className="absolute top-1/2 right-2 flex size-6 -translate-y-1/2 cursor-pointer items-center justify-center rounded-md text-ink-muted hover:bg-surface-subtle hover:text-ink"
          >
            <X className="size-3.5" aria-hidden="true" />
          </button>
        ) : null}
      </div>

      {open && !disabled ? (
        <ul
          id={listId}
          role="listbox"
          className="absolute z-20 mt-1.5 max-h-60 w-full overflow-auto rounded-xl border border-border bg-surface p-1 shadow-overlay"
        >
          {loading ? (
            <li className="px-3 py-2.5 text-sm text-ink-muted" aria-busy="true">
              {emptyMessage ?? "\u2026"}
            </li>
          ) : options.length === 0 ? (
            <li className="px-3 py-2.5 text-sm text-ink-muted">{emptyMessage}</li>
          ) : (
            options.map((opt) => (
              <li key={opt.id} role="option" aria-selected={opt.id === value}>
                <button
                  type="button"
                  className={cn(
                    "flex w-full cursor-pointer flex-col items-start rounded-lg px-3 py-2 text-left text-sm transition-colors",
                    opt.id === value
                      ? "bg-accent-tint/60 font-medium text-ink"
                      : "hover:bg-surface-muted",
                  )}
                  onClick={() => {
                    onChange(opt.id, opt);
                    setQuery("");
                    setOpen(false);
                  }}
                >
                  <span className="truncate font-medium text-ink">{opt.label}</span>
                  {opt.sublabel ? (
                    <span className="mt-0.5 truncate font-mono text-xs text-ink-muted">
                      {opt.sublabel}
                    </span>
                  ) : null}
                </button>
              </li>
            ))
          )}
        </ul>
      ) : null}
    </div>
  );
}
