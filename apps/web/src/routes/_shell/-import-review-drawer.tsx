import {
  ImportEntityType,
  ImportIssue,
  validateEik,
  type ImportReviewRow,
  type ResolveImportReviewBody,
} from "@ddcrm/shared";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { useAreasControllerList } from "@/api/generated/areas/areas";
import { useSiteTypesControllerList } from "@/api/generated/site-types/site-types";
import { isApiRequestError } from "@/api/mutator";
import { listImportReview, resolveImportReview } from "@/api/rambo-import";
import { Drawer } from "@/components/drawer";
import { EmptyState } from "@/components/empty-state";
import { FormField } from "@/components/form-field";
import { SoftPill } from "@/components/list-chrome";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { translateApiError } from "@/lib/error-message";
import { cn } from "@/lib/utils";
import { ClientSearchFilter } from "./-client-search-filter";

/** Read the first non-empty string among raw_data keys (supports string / string[] / number). */
function pick(raw: Record<string, unknown>, ...keys: string[]): string {
  for (const key of keys) {
    const v = raw[key];
    if (Array.isArray(v)) {
      const joined = v.map((x) => String(x ?? "").trim()).filter(Boolean).join(", ");
      if (joined) return joined;
    } else if (v != null) {
      const s = String(v).trim();
      if (s) return s;
    }
  }
  return "";
}

function needsClientStep(row: ImportReviewRow): boolean {
  return (
    row.entityType === ImportEntityType.CLIENT ||
    row.issue === ImportIssue.CLIENT_NOT_FOUND ||
    row.issue === ImportIssue.MISSING_EIK
  );
}

export type ImportReviewDrawerProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Called whenever the known number of unresolved rows changes. */
  onTotalChange?: (total: number) => void;
};

export function ImportReviewDrawer({ open, onOpenChange, onTotalChange }: ImportReviewDrawerProps) {
  const { t } = useTranslation("import");
  const { t: te } = useTranslation("errors");
  const [rows, setRows] = useState<ImportReviewRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoading(true);
    setLoadFailed(false);
    setSelectedId(null);
    void (async () => {
      try {
        const res = await listImportReview();
        if (cancelled) return;
        setRows(res.data.items);
        onTotalChange?.(res.data.total);
      } catch {
        if (!cancelled) setLoadFailed(true);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open]);

  const onResolved = useCallback(
    (id: string) => {
      setRows((prev) => {
        const next = prev.filter((r) => r.id !== id);
        onTotalChange?.(next.length);
        return next;
      });
      setSelectedId(null);
    },
    [onTotalChange],
  );

  return (
    <Drawer
      open={open}
      onOpenChange={onOpenChange}
      title={t("review.title")}
      description={t("review.hint")}
      dirty={false}
      className="sm:max-w-xl"
    >
      <div data-testid="import-review-drawer" className="space-y-3">
        {loading ? (
          <p className="text-sm text-ink-muted" role="status">
            {t("review.loading")}
          </p>
        ) : loadFailed ? (
          <p className="text-sm text-bad-ink" role="alert">
            {t("review.loadFailed")}
          </p>
        ) : rows.length === 0 ? (
          <EmptyState message={t("review.empty")} />
        ) : (
          <>
            <p className="text-sm text-ink-muted" data-testid="import-review-count">
              {t("review.count", { count: rows.length })}
            </p>
            <ul className="space-y-2">
              {rows.map((row) => (
                <ReviewRowItem
                  key={row.id}
                  row={row}
                  selected={selectedId === row.id}
                  onToggle={() => setSelectedId((cur) => (cur === row.id ? null : row.id))}
                  onResolved={() => onResolved(row.id)}
                  showError={(err) =>
                    toast.error(
                      isApiRequestError(err) ? translateApiError(te, err.code) : te("unknown"),
                    )
                  }
                />
              ))}
            </ul>
          </>
        )}
      </div>
    </Drawer>
  );
}

function ReviewRowItem({
  row,
  selected,
  onToggle,
  onResolved,
  showError,
}: {
  row: ImportReviewRow;
  selected: boolean;
  onToggle: () => void;
  onResolved: () => void;
  showError: (err: unknown) => void;
}) {
  const { t } = useTranslation("import");
  const raw = row.rawData;
  const firmName = pick(raw, "firmName");
  const eik = pick(raw, "eikRaw", "eik");
  const address = pick(raw, "siteAddress", "firmAddress");
  const issueLabel = t(`review.issues.${row.issue}`, { defaultValue: row.issue });

  return (
    <li
      className={cn(
        "rounded-lg border border-border bg-surface",
        selected && "ring-1 ring-inset ring-ink/20",
      )}
      data-testid={`import-review-row-${row.id}`}
    >
      <button
        type="button"
        className="flex w-full cursor-pointer flex-col gap-1.5 px-3 py-2.5 text-left"
        aria-expanded={selected}
        onClick={onToggle}
      >
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="font-mono text-ink-muted">{t("review.rowNumber", { n: row.rowNumber })}</span>
          <SoftPill>{t(`review.entity.${row.entityType}`)}</SoftPill>
          <SoftPill className="bg-warn-bg text-warn-ink">{issueLabel}</SoftPill>
        </div>
        <p className="text-sm font-medium text-ink">{firmName || t("review.noName")}</p>
        <p className="truncate text-xs text-ink-muted">
          <span className="font-mono">{eik || t("review.noEik")}</span>
          {address ? ` · ${address}` : ""}
        </p>
      </button>
      {selected ? (
        <ResolutionForm row={row} onResolved={onResolved} showError={showError} />
      ) : null}
    </li>
  );
}

function ResolutionForm({
  row,
  onResolved,
  showError,
}: {
  row: ImportReviewRow;
  onResolved: () => void;
  showError: (err: unknown) => void;
}) {
  const { t } = useTranslation("import");
  const raw = row.rawData;
  const clientStep = needsClientStep(row);
  const siteStep =
    row.entityType === ImportEntityType.SITE ||
    row.issue === ImportIssue.MULTIPLE_AREAS ||
    row.issue === ImportIssue.MISSING_AREA;

  const { data: areasData } = useAreasControllerList({ page: 1, pageSize: 100, isActive: true });
  const { data: typesData } = useSiteTypesControllerList();
  const areas = useMemo(() => areasData?.data.items ?? [], [areasData?.data.items]);
  const siteTypes = useMemo(() => typesData?.data.items ?? [], [typesData?.data.items]);

  const [clientId, setClientId] = useState<string | null>(null);
  const [clientLabel, setClientLabel] = useState("");
  const [createMode, setCreateMode] = useState(false);
  const [name, setName] = useState("");
  const [eik, setEik] = useState("");
  const [areaId, setAreaId] = useState("");
  const [siteTypeId, setSiteTypeId] = useState("");
  const [eikError, setEikError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const rawArea = pick(raw, "area", "areas");
  const rawSector = pick(raw, "sector", "sectors");

  const clientReady = !clientStep || clientId !== null || createMode;

  async function submit() {
    if (!clientReady) return;
    const body: ResolveImportReviewBody = { eik: undefined, name: undefined };
    if (clientStep) {
      if (createMode) {
        const eikTrim = eik.trim();
        if (eikTrim && !validateEik(eikTrim)) {
          setEikError(t("review.eikInvalid"));
          return;
        }
        setEikError(null);
        body.createClient = true;
        if (eikTrim) body.eik = eikTrim;
        if (name.trim()) body.name = name.trim();
      } else if (clientId) {
        body.clientId = clientId;
      }
    }
    if (siteStep) {
      if (areaId) body.areaId = areaId;
      if (siteTypeId) body.siteTypeId = siteTypeId;
    }
    setPending(true);
    try {
      await resolveImportReview(row.id, body);
      toast.success(t("review.resolved"));
      onResolved();
    } catch (err) {
      showError(err);
    } finally {
      setPending(false);
    }
  }

  return (
    <div
      className="space-y-4 border-t border-border px-3 py-3"
      data-testid="import-review-form"
    >
      {clientStep ? (
        <section className="space-y-2">
          <h3 className="type-section">{t("review.clientSection")}</h3>
          <div className="space-y-1.5">
            <Label>{t("review.pickClient")}</Label>
            <ClientSearchFilter
              value={clientId}
              label={clientLabel}
              onChange={(id, label) => {
                setClientId(id);
                setClientLabel(label);
                if (id) setCreateMode(false);
              }}
              placeholder={t("review.clientPlaceholder")}
              emptyMessage={t("review.clientEmpty")}
              data-testid="import-review-client-search"
            />
          </div>
          {createMode ? (
            <div className="space-y-3 rounded-lg bg-surface-subtle p-3">
              <FormField label={t("review.newName")}>
                <Input
                  value={name}
                  placeholder={pick(raw, "firmName")}
                  onChange={(e) => setName(e.target.value)}
                  data-testid="import-review-new-name"
                />
              </FormField>
              <FormField label={t("review.newEik")} error={eikError ?? undefined}>
                <Input
                  value={eik}
                  className="font-mono"
                  placeholder={pick(raw, "eikRaw", "eik")}
                  onChange={(e) => {
                    setEik(e.target.value);
                    setEikError(null);
                  }}
                  data-testid="import-review-new-eik"
                />
              </FormField>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setCreateMode(false)}
              >
                {t("review.cancelCreate")}
              </Button>
            </div>
          ) : (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => {
                setCreateMode(true);
                setClientId(null);
                setClientLabel("");
              }}
              data-testid="import-review-create-client"
            >
              {t("review.createClient")}
            </Button>
          )}
        </section>
      ) : null}

      {siteStep ? (
        <section className="space-y-3">
          <h3 className="type-section">{t("review.siteSection")}</h3>
          <FormField
            label={t("review.area")}
            hint={rawArea ? t("review.fromFile", { value: rawArea }) : undefined}
          >
            <Select value={areaId || undefined} onValueChange={setAreaId}>
              <SelectTrigger data-testid="import-review-area">
                <SelectValue placeholder={t("review.areaPlaceholder")} />
              </SelectTrigger>
              <SelectContent>
                {areas.map((a) => (
                  <SelectItem key={a.id} value={a.id}>
                    {a.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </FormField>
          <FormField
            label={t("review.siteType")}
            hint={rawSector ? t("review.fromFile", { value: rawSector }) : undefined}
          >
            <Select value={siteTypeId || undefined} onValueChange={setSiteTypeId}>
              <SelectTrigger data-testid="import-review-site-type">
                <SelectValue placeholder={t("review.siteTypePlaceholder")} />
              </SelectTrigger>
              <SelectContent>
                {siteTypes.map((ty) => (
                  <SelectItem key={ty.id} value={ty.id}>
                    {ty.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </FormField>
        </section>
      ) : null}

      <Button
        type="button"
        disabled={!clientReady || pending}
        onClick={() => void submit()}
        data-testid="import-review-submit"
      >
        {pending ? t("review.submitting") : t("review.submit")}
      </Button>
    </div>
  );
}
