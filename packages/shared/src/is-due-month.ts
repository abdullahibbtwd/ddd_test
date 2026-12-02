import { addMonths, frequencyMonths, monthDiff, monthOf } from "./dates";
import { SubscriptionFrequency } from "./subscription-frequency";

export type IsDueMonthInput = {
  /** Subscription start date (YYYY-MM-DD). */
  startDate: string;
  frequency: SubscriptionFrequency;
  /** Target month as YYYY-MM. */
  asOfMonth: string;
  /** Optional subscription end date (YYYY-MM-DD); months after end are not due. */
  endDate?: string | null;
};

/**
 * Whether `asOfMonth` is a billing due month for the subscription.
 *
 * Due months are month(start_date), +k, +2k, … within [start, end],
 * where k = frequencyMonths(frequency). ON_DEMAND never auto-bills.
 */
export function isDueMonth(input: IsDueMonthInput): boolean {
  const k = frequencyMonths(input.frequency);
  if (k === null) {
    // ON_DEMAND — never auto-bill.
    return false;
  }

  const startMonth = monthOf(input.startDate);
  const asOf = input.asOfMonth;

  if (asOf < startMonth) {
    return false;
  }
  if (input.endDate) {
    const endMonth = monthOf(input.endDate);
    if (asOf > endMonth) {
      return false;
    }
  }

  const diff = monthDiff(asOf, startMonth);
  return diff % k === 0;
}

/**
 * Next due month on or after `asOfMonth` (or null for ON_DEMAND / past end).
 * Useful for diagnostics; batch uses isDueMonth directly.
 */
export function nextDueMonthFromStart(input: IsDueMonthInput): string | null {
  const k = frequencyMonths(input.frequency);
  if (k === null) return null;

  const startMonth = monthOf(input.startDate);
  if (input.asOfMonth < startMonth) {
    return startMonth;
  }

  const diff = monthDiff(input.asOfMonth, startMonth);
  const steps = Math.ceil(diff / k);
  const candidate = addMonths(startMonth, steps * k);

  if (input.endDate && candidate > monthOf(input.endDate)) {
    return null;
  }
  return candidate;
}
