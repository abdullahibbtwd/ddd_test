import { useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import {
  getCompanyProfileControllerGetQueryKey,
  useCompanyProfileControllerGet,
  useCompanyProfileControllerUpdate,
} from "@/api/generated/company-profile/company-profile";
import { isApiRequestError } from "@/api/mutator";
import { FormField } from "@/components/form-field";
import { SettingsLoadingRows } from "@/components/settings-chrome";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { translateApiError } from "@/lib/error-message";

export const Route = createFileRoute("/_shell/settings/company")({
  component: CompanySettingsPage,
});

type FormState = {
  legalName: string;
  eik: string;
  vatNumber: string;
  registeredAddress: string;
  mol: string;
  iban: string;
  bankName: string;
  phone: string;
  email: string;
};

const EMPTY: FormState = {
  legalName: "",
  eik: "",
  vatNumber: "",
  registeredAddress: "",
  mol: "",
  iban: "",
  bankName: "",
  phone: "",
  email: "",
};

const REQUIRED_FIELDS = [
  "legalName",
  "eik",
  "registeredAddress",
  "mol",
  "iban",
  "bankName",
] as const;

function CompanySettingsPage() {
  const { t } = useTranslation("company");
  const { t: tc } = useTranslation("common");
  const { t: te } = useTranslation("errors");
  const queryClient = useQueryClient();

  const query = useCompanyProfileControllerGet();
  const updateMutation = useCompanyProfileControllerUpdate();
  const profile = query.data?.data;

  const [form, setForm] = useState<FormState>(EMPTY);
  const [errors, setErrors] = useState<Partial<Record<keyof FormState, string>>>({});

  useEffect(() => {
    if (!profile) return;
    // Placeholder values are not meaningful to the user — start from a blank form.
    setForm(
      profile.isPlaceholder
        ? EMPTY
        : {
            legalName: profile.legalName,
            eik: profile.eik,
            vatNumber: profile.vatNumber ?? "",
            registeredAddress: profile.registeredAddress,
            mol: profile.mol,
            iban: profile.iban,
            bankName: profile.bankName,
            phone: profile.phone ?? "",
            email: profile.email ?? "",
          },
    );
    setErrors({});
  }, [profile]);

  function setField(key: keyof FormState, value: string) {
    setForm((prev) => ({ ...prev, [key]: value }));
    setErrors((prev) => ({ ...prev, [key]: undefined }));
  }

  async function handleSave() {
    const nextErrors: Partial<Record<keyof FormState, string>> = {};
    for (const key of REQUIRED_FIELDS) {
      const min = key === "eik" ? 1 : 2;
      if (form[key].trim().length < min) nextErrors[key] = t("errors.required");
    }
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0) return;

    try {
      await updateMutation.mutateAsync({
        data: {
          legalName: form.legalName.trim(),
          eik: form.eik.trim(),
          vatNumber: form.vatNumber.trim() === "" ? null : form.vatNumber.trim(),
          registeredAddress: form.registeredAddress.trim(),
          mol: form.mol.trim(),
          iban: form.iban.trim(),
          bankName: form.bankName.trim(),
          phone: form.phone.trim() === "" ? null : form.phone.trim(),
          email: form.email.trim() === "" ? null : form.email.trim(),
        },
      });
      await queryClient.invalidateQueries({
        queryKey: getCompanyProfileControllerGetQueryKey(),
      });
      toast.success(t("saved"));
    } catch (err) {
      toast.error(isApiRequestError(err) ? translateApiError(te, err.code) : te("unknown"));
    }
  }

  if (query.isLoading) {
    return <SettingsLoadingRows label={t("tab")} />;
  }

  if (query.isError || !profile) {
    return <p className="text-sm text-ink-muted">{t("loadError")}</p>;
  }

  return (
    <div className="max-w-2xl space-y-5" data-testid="company-profile-form">
      {profile.isPlaceholder ? (
        <div
          role="status"
          className="rounded-lg bg-warn-bg px-4 py-3 text-sm text-warn-ink ring-1 ring-inset ring-warn-ink/15"
          data-testid="company-placeholder-banner"
        >
          {t("placeholderBanner")}
        </div>
      ) : null}

      <p className="text-sm text-ink-muted">{t("note")}</p>

      <div className="grid gap-4 sm:grid-cols-2">
        <FormField
          label={t("fields.legalName")}
          required
          error={errors.legalName}
          className="sm:col-span-2"
        >
          <Input
            value={form.legalName}
            onChange={(e) => setField("legalName", e.target.value)}
            data-testid="company-legal-name"
          />
        </FormField>
        <FormField label={t("fields.eik")} required error={errors.eik}>
          <Input
            value={form.eik}
            onChange={(e) => setField("eik", e.target.value)}
            data-testid="company-eik"
          />
        </FormField>
        <FormField label={t("fields.vatNumber")}>
          <Input
            value={form.vatNumber}
            onChange={(e) => setField("vatNumber", e.target.value)}
            data-testid="company-vat-number"
          />
        </FormField>
        <FormField
          label={t("fields.registeredAddress")}
          required
          error={errors.registeredAddress}
          className="sm:col-span-2"
        >
          <Input
            value={form.registeredAddress}
            onChange={(e) => setField("registeredAddress", e.target.value)}
            data-testid="company-address"
          />
        </FormField>
        <FormField label={t("fields.mol")} required error={errors.mol}>
          <Input
            value={form.mol}
            onChange={(e) => setField("mol", e.target.value)}
            data-testid="company-mol"
          />
        </FormField>
        <FormField label={t("fields.iban")} required error={errors.iban}>
          <Input
            value={form.iban}
            onChange={(e) => setField("iban", e.target.value)}
            data-testid="company-iban"
          />
        </FormField>
        <FormField
          label={t("fields.bankName")}
          required
          error={errors.bankName}
          className="sm:col-span-2"
        >
          <Input
            value={form.bankName}
            onChange={(e) => setField("bankName", e.target.value)}
            data-testid="company-bank"
          />
        </FormField>
        <FormField label={t("fields.phone")}>
          <Input
            value={form.phone}
            onChange={(e) => setField("phone", e.target.value)}
            data-testid="company-phone"
          />
        </FormField>
        <FormField label={t("fields.email")}>
          <Input
            type="email"
            value={form.email}
            onChange={(e) => setField("email", e.target.value)}
            data-testid="company-email"
          />
        </FormField>
      </div>

      <p className="text-sm text-ink-muted" data-testid="company-logo-note">
        {t("logoNote")}
      </p>

      <Button
        type="button"
        onClick={() => void handleSave()}
        disabled={updateMutation.isPending}
        data-testid="company-save"
      >
        {tc("actions.save")}
      </Button>
    </div>
  );
}
