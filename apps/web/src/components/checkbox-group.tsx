import { Search, X } from "lucide-react";
import { useMemo, useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";

export interface CheckboxGroupOption {
  value: string;
  label: ReactNode;
  /** Optional plain-text string used for search filtering when label is JSX. */
  searchText?: string;
}

export interface CheckboxGroupProps {
  options: CheckboxGroupOption[];
  value: string[];
  onChange: (value: string[]) => void;
  disabled?: boolean;
  className?: string;
  name?: string;
  /** Enable search bar + capped scrollable box. Defaults to true when options > 6. */
  searchable?: boolean;
  searchPlaceholder?: string;
  emptyMessage?: string;
  selectedLabel?: string;
  maxHeightClassName?: string;
  /** Optional trailing badge rendered inside the row & selected chip (e.g. "Lead"). */
  badgeForValue?: (value: string) => ReactNode;
}

/** Framed multi-select checklist with automatic search + height cap for large lists. */
export function CheckboxGroup({
  options,
  value,
  onChange,
  disabled,
  className,
  name,
  searchable,
  searchPlaceholder = "Search…",
  emptyMessage = "No matches.",
  selectedLabel,
  maxHeightClassName = "max-h-56",
  badgeForValue,
}: CheckboxGroupProps) {
  const [query, setQuery] = useState("");
  const showSearch = searchable ?? options.length > 6;

  function toggle(optionValue: string, checked: boolean) {
    if (checked) {
      if (!value.includes(optionValue)) onChange([...value, optionValue]);
    } else {
      onChange(value.filter((v) => v !== optionValue));
    }
  }

  const optionByValue = useMemo(
    () => new Map(options.map((opt) => [opt.value, opt])),
    [options],
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options;
    return options.filter((opt) => {
      const text =
        opt.searchText ?? (typeof opt.label === "string" ? opt.label : "");
      return text.toLowerCase().includes(q);
    });
  }, [options, query]);

  const selectedChips = useMemo(
    () =>
      value
        .map((v) => optionByValue.get(v))
        .filter((o): o is CheckboxGroupOption => Boolean(o)),
    [value, optionByValue],
  );

  return (
    <div className={cn("space-y-2.5", className)}>
      {showSearch && selectedChips.length > 0 ? (
        <div className="flex flex-wrap items-center gap-1.5">
          {selectedChips.map((chip) => {
            const badge = badgeForValue?.(chip.value);
            return (
              <span
                key={chip.value}
                className="inline-flex items-center gap-1.5 rounded-full border border-accent/20 bg-accent-tint/70 py-1 pr-1.5 pl-2.5 text-xs font-medium text-ink"
              >
                <span className="max-w-[12rem] truncate">{chip.label}</span>
                {badge ? (
                  <span className="rounded-full bg-surface px-1.5 py-0.5 text-[10px] font-semibold text-accent ring-1 ring-inset ring-accent/20">
                    {badge}
                  </span>
                ) : null}
                {!disabled ? (
                  <button
                    type="button"
                    aria-label={typeof chip.label === "string" ? chip.label : undefined}
                    onClick={() => toggle(chip.value, false)}
                    className="flex size-4 cursor-pointer items-center justify-center rounded-full text-ink-muted transition-colors hover:bg-surface hover:text-ink"
                  >
                    <X className="size-3" aria-hidden="true" />
                  </button>
                ) : null}
              </span>
            );
          })}
        </div>
      ) : null}

      <div className="overflow-hidden rounded-xl border border-border bg-surface">
        {showSearch ? (
          <div className="flex items-center gap-2 border-b border-border bg-surface-muted px-3 py-2">
            <Search className="size-3.5 shrink-0 text-ink-faint" aria-hidden="true" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={searchPlaceholder}
              disabled={disabled}
              className="h-6 min-w-0 flex-1 bg-transparent text-sm text-ink outline-none placeholder:text-ink-faint"
            />
            {query ? (
              <button
                type="button"
                onClick={() => setQuery("")}
                className="flex size-5 cursor-pointer items-center justify-center rounded text-ink-muted hover:bg-surface-subtle hover:text-ink"
              >
                <X className="size-3" aria-hidden="true" />
              </button>
            ) : selectedLabel ? (
              <span className="shrink-0 text-[11px] font-medium text-ink-muted tabular-nums">
                {selectedLabel}
              </span>
            ) : null}
          </div>
        ) : null}

        <div
          className={cn(
            "divide-y divide-border/60 overflow-y-auto",
            showSearch && maxHeightClassName,
          )}
        >
          {filtered.length === 0 ? (
            <p className="px-3 py-5 text-center text-xs text-ink-muted">{emptyMessage}</p>
          ) : (
            filtered.map((option) => {
              const id = name ? `${name}-${option.value}` : option.value;
              const checked = value.includes(option.value);
              const badge = badgeForValue?.(option.value);
              return (
                <div
                  key={option.value}
                  className={cn(
                    "flex items-center justify-between gap-2 px-3 py-2 transition-colors",
                    checked ? "bg-accent-tint/25" : "hover:bg-surface-muted",
                  )}
                >
                  <div className="flex min-w-0 flex-1 items-center gap-2.5">
                    <Checkbox
                      id={id}
                      checked={checked}
                      disabled={disabled}
                      onCheckedChange={(state) => toggle(option.value, state === true)}
                    />
                    <Label
                      htmlFor={id}
                      className="min-w-0 flex-1 cursor-pointer truncate font-normal text-ink"
                    >
                      {option.label}
                    </Label>
                  </div>
                  {badge ? (
                    <span className="shrink-0 rounded-md bg-accent-tint px-2 py-0.5 text-[11px] font-medium text-accent">
                      {badge}
                    </span>
                  ) : null}
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
