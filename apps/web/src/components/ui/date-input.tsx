import { Calendar } from "lucide-react";
import {
  useEffect,
  useId,
  useRef,
  useState,
  type ChangeEvent,
  type InputHTMLAttributes,
  type KeyboardEvent,
  type Ref,
} from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { controlClassName } from "@/components/ui/input";
import { isoToInputDate, maskInputDate, parseInputDate } from "@/lib/format";
import { cn } from "@/lib/utils";

export type DateInputProps = Omit<
  InputHTMLAttributes<HTMLInputElement>,
  "type" | "value" | "onChange" | "defaultValue" | "size"
> & {
  /** Calendar date as 'YYYY-MM-DD', or empty string. */
  value: string;
  onChange: (value: string) => void;
  ref?: Ref<HTMLInputElement>;
};

export function DateInput({
  value,
  onChange,
  className,
  disabled,
  id,
  min,
  max,
  placeholder,
  ref,
  onBlur,
  onFocus,
  ...props
}: DateInputProps) {
  const { t, i18n } = useTranslation();
  const autoId = useId();
  const textId = id ?? autoId;
  const pickerRef = useRef<HTMLInputElement>(null);
  const [text, setText] = useState(() => (value ? isoToInputDate(value) : ""));
  const [focused, setFocused] = useState(false);

  useEffect(() => {
    if (!focused) {
      setText(value ? isoToInputDate(value) : "");
    }
  }, [value, focused]);

  function commitText(next: string) {
    const trimmed = next.trim();
    if (!trimmed) {
      if (value) onChange("");
      setText("");
      return;
    }
    const parsed = parseInputDate(trimmed);
    if (!parsed) {
      setText(value ? isoToInputDate(value) : "");
      return;
    }
    if (min && parsed < min) {
      setText(value ? isoToInputDate(value) : "");
      return;
    }
    if (max && parsed > max) {
      setText(value ? isoToInputDate(value) : "");
      return;
    }
    setText(isoToInputDate(parsed));
    if (parsed !== value) onChange(parsed);
  }

  function openPicker() {
    const el = pickerRef.current;
    if (!el || disabled) return;
    try {
      el.showPicker();
    } catch {
      el.click();
    }
  }

  function applyParsed(parsed: string) {
    if (min && parsed < min) return;
    if (max && parsed > max) return;
    setText(isoToInputDate(parsed));
    if (parsed !== value) onChange(parsed);
  }

  function onTextChange(e: ChangeEvent<HTMLInputElement>) {
    const raw = e.target.value;
    const pastedIso = parseInputDate(raw);
    if (pastedIso && /^\d{4}-\d{2}-\d{2}$/.test(raw.trim())) {
      applyParsed(pastedIso);
      return;
    }
    const masked = maskInputDate(raw);
    setText(masked);
    if (masked.length === 10) {
      const parsed = parseInputDate(masked);
      if (parsed) applyParsed(parsed);
    }
  }

  function onTextKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Enter") {
      commitText(text);
    }
  }

  function onPickerChange(e: ChangeEvent<HTMLInputElement>) {
    const next = e.target.value;
    setText(next ? isoToInputDate(next) : "");
    onChange(next);
  }

  return (
    <div className={cn("relative", className)}>
      <input
        {...props}
        ref={ref}
        id={textId}
        type="text"
        inputMode="numeric"
        autoComplete="off"
        spellCheck={false}
        disabled={disabled}
        placeholder={placeholder ?? t("form.datePlaceholder")}
        value={text}
        onChange={onTextChange}
        onKeyDown={onTextKeyDown}
        onFocus={(e) => {
          setFocused(true);
          onFocus?.(e);
        }}
        onBlur={(e) => {
          setFocused(false);
          commitText(text);
          onBlur?.(e);
        }}
        className={cn(controlClassName, "h-10 w-full pr-10")}
      />
      <Button
        type="button"
        variant="ghost"
        size="icon"
        tabIndex={-1}
        disabled={disabled}
        aria-label={t("form.pickDate")}
        className="absolute top-1/2 right-0.5 size-9 -translate-y-1/2 text-[#64748B] hover:bg-transparent hover:text-[#14452F]"
        onClick={openPicker}
      >
        <Calendar />
      </Button>
      <input
        ref={pickerRef}
        type="date"
        lang={i18n.language}
        tabIndex={-1}
        disabled={disabled}
        min={min}
        max={max}
        value={value || ""}
        onChange={onPickerChange}
        aria-hidden
        className="pointer-events-none absolute h-0 w-0 opacity-0"
      />
    </div>
  );
}
