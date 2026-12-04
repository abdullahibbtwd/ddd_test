import {
  ServiceType,
  SubscriptionFrequency,
  todayInSofia,
  type ServiceType as ServiceTypeT,
  type SubscriptionFrequency as SubscriptionFrequencyT,
} from "@ddcrm/shared";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { isApiRequestError } from "@/api/mutator";
import { bulkCreateSubscriptions } from "@/api/subscriptions-bulk";
import { CheckboxGroup } from "@/components/checkbox-group";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { FormField } from "@/components/form-field";
import { Checkbox } from "@/components/ui/checkbox";
import { DateInput } from "@/components/ui/date-input";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

const ALL_SERVICES = Object.values(ServiceType) as ServiceTypeT[];
const ALL_FREQUENCIES = Object.values(SubscriptionFrequency) as SubscriptionFrequencyT[];

export type SitesBulkSubscriptionDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  siteIds: string[];
  /** Called after a successful bulk create (clear selection, invalidate queries). */
  onCreated: () => void | Promise<void>;
};

export function SitesBulkSubscriptionDialog({
  open,
  onOpenChange,
  siteIds,
  onCreated,
}: SitesBulkSubscriptionDialogProps) {
  const { t } = useTranslation("sites");
  const { t: te } = useTranslation("errors");

  const [services, setServices] = useState<string[]>([ServiceType.INSECT_CONTROL]);
  const [frequency, setFrequency] = useState<SubscriptionFrequencyT>(
    SubscriptionFrequency.MONTHLY,
  );
  const [rate, setRate] = useState("");
  const [rateIncludesVat, setRateIncludesVat] = useState(true);
  const [startDate, setStartDate] = useState(() => todayInSofia(new Date()));
  const [endDate, setEndDate] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  useEffect(() => {
    if (!open) return;
    setServices([ServiceType.INSECT_CONTROL]);
    setFrequency(SubscriptionFrequency.MONTHLY);
    setRate("");
    setRateIncludesVat(true);
    setStartDate(todayInSofia(new Date()));
    setEndDate("");
    setErrors({});
    setFormError(null);
  }, [open]);

  async function submit() {
    const next: Record<string, string> = {};
    if (services.length === 0) next.services = t("subscription.servicesRequired");
    const rateNum = Number(rate.replace(",", "."));
    if (rate.trim() === "" || !Number.isFinite(rateNum) || rateNum < 0) {
      next.rate = t("subscription.rateInvalid");
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate)) {
      next.startDate = t("subscription.startRequired");
    }
    setErrors(next);
    if (Object.keys(next).length > 0) return;

    setFormError(null);
    setPending(true);
    try {
      const res = await bulkCreateSubscriptions({
        siteIds,
        services: services as ServiceTypeT[],
        frequency,
        rate: rateNum,
        rateIncludesVat,
        startDate,
        endDate: endDate || null,
      });
      const { created, skippedSiteIds, warnings } = res.data;
      toast.success(t("bulk.success", { count: created.length }));
      if (skippedSiteIds.length > 0) {
        toast.warning(t("bulk.skipped", { count: skippedSiteIds.length }));
      }
      if (warnings.length > 0) {
        toast.warning(t("bulk.warnings", { list: warnings.join("; ") }));
      }
      await onCreated();
      onOpenChange(false);
    } catch (err) {
      setFormError(
        isApiRequestError(err) ? te(err.code, { defaultValue: te("unknown") }) : te("unknown"),
      );
    } finally {
      setPending(false);
    }
  }

  const serviceOptions = ALL_SERVICES.map((value) => ({
    value,
    label: t(`subscription.servicesEnum.${value}`),
  }));

  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t("bulk.title")}
      description={t("bulk.description", { count: siteIds.length })}
      confirmLabel={t("bulk.confirm")}
      onConfirm={() => void submit()}
      loading={pending}
    >
      <div className="space-y-4" data-testid="sites-bulk-sub-dialog">
        {formError ? (
          <p className="text-sm text-bad-ink" role="alert">
            {formError}
          </p>
        ) : null}
        <FormField label={t("bulk.services")} required error={errors.services}>
          <CheckboxGroup
            name="bulk-subscription-services"
            options={serviceOptions}
            value={services}
            onChange={setServices}
          />
        </FormField>
        <FormField label={t("subscription.frequency")} required>
          <Select
            value={frequency}
            onValueChange={(v) => setFrequency(v as SubscriptionFrequencyT)}
          >
            <SelectTrigger data-testid="sites-bulk-sub-frequency">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {ALL_FREQUENCIES.map((f) => (
                <SelectItem key={f} value={f}>
                  {t(`subscription.frequencies.${f}`)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </FormField>
        <FormField label={t("subscription.rate")} required error={errors.rate}>
          <Input
            type="number"
            inputMode="decimal"
            min={0}
            step="0.01"
            className="num"
            value={rate}
            onChange={(e) => setRate(e.target.value)}
            data-testid="sites-bulk-sub-rate"
          />
        </FormField>
        <div className="flex items-center gap-2">
          <Checkbox
            id="bulk-rate-includes-vat"
            checked={rateIncludesVat}
            onCheckedChange={(state) => setRateIncludesVat(state === true)}
          />
          <Label htmlFor="bulk-rate-includes-vat" className="font-normal">
            {t("subscription.rateIncludesVat")}
          </Label>
        </div>
        <FormField label={t("subscription.startDate")} required error={errors.startDate}>
          <DateInput value={startDate} onChange={setStartDate} />
        </FormField>
        <FormField label={t("subscription.endDate")}>
          <DateInput value={endDate} onChange={setEndDate} />
        </FormField>
      </div>
    </ConfirmDialog>
  );
}
