import type { ImportBatchSummary } from "@ddcrm/shared";
import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import {
  commitRamboImport,
  downloadRamboReviewCsv,
  dryRunRamboImport,
  getLatestRamboImport,
  listImportReview,
  rollbackRamboImport,
} from "@/api/rambo-import";
import { isApiRequestError } from "@/api/mutator";
import { SoftPill } from "@/components/list-chrome";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { translateApiError } from "@/lib/error-message";
import { ImportReviewDrawer } from "./-import-review-drawer";

export const Route = createFileRoute("/_shell/settings/import")({
  component: ImportSettingsPage,
});

export function ImportSettingsPage() {
  const { t } = useTranslation("import");
  const { t: te } = useTranslation("errors");
  const inputRef = useRef<HTMLInputElement>(null);

  const [file, setFile] = useState<File | null>(null);
  const [summary, setSummary] = useState<ImportBatchSummary | null>(null);
  const [dryRunPending, setDryRunPending] = useState(false);
  const [commitPending, setCommitPending] = useState(false);
  const [rollbackPending, setRollbackPending] = useState(false);
  const [downloadPending, setDownloadPending] = useState(false);
  const [reviewOpen, setReviewOpen] = useState(false);
  const [reviewTotal, setReviewTotal] = useState(0);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const res = await getLatestRamboImport();
        if (!cancelled) setSummary(res.data);
      } catch {
        // No batches yet — leave empty.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const summaryStatus = summary?.status;
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const res = await listImportReview();
        if (!cancelled) setReviewTotal(res.data.total);
      } catch {
        // Badge is best-effort.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [summaryStatus]);

  function showError(err: unknown) {
    toast.error(isApiRequestError(err) ? translateApiError(te, err.code) : te("unknown"));
  }

  function isXlsx(f: File) {
    return f.name.toLowerCase().endsWith(".xlsx");
  }

  async function runDryRun(nextFile: File) {
    if (!isXlsx(nextFile)) {
      toast.error(t("errors.badType"));
      return;
    }
    setDryRunPending(true);
    setSummary(null);
    try {
      const res = await dryRunRamboImport(nextFile);
      setSummary(res.data);
      toast.success(t("toast.dryRunOk"));
    } catch (err) {
      showError(err);
    } finally {
      setDryRunPending(false);
    }
  }

  function onFileChange(list: FileList | null) {
    const next = list?.[0] ?? null;
    setFile(next);
    setSummary(null);
    if (next) void runDryRun(next);
  }

  async function onDryRunClick() {
    if (!file) {
      toast.error(t("errors.noFile"));
      return;
    }
    await runDryRun(file);
  }

  async function onDownloadReview() {
    if (!summary) return;
    setDownloadPending(true);
    try {
      await downloadRamboReviewCsv(summary.id);
      toast.success(t("toast.downloadOk"));
    } catch (err) {
      showError(err);
    } finally {
      setDownloadPending(false);
    }
  }

  async function onConfirm() {
    if (!summary || summary.status !== "DRY_RUN") return;
    setCommitPending(true);
    try {
      const res = await commitRamboImport(summary.id);
      setSummary(res.data);
      toast.success(t("toast.commitOk"));
    } catch (err) {
      showError(err);
    } finally {
      setCommitPending(false);
    }
  }

  async function onRollback() {
    if (!summary || summary.status !== "COMMITTED") return;
    setRollbackPending(true);
    try {
      const res = await rollbackRamboImport(summary.id);
      setSummary(res.data);
      toast.success(t("toast.rollbackOk"));
    } catch (err) {
      showError(err);
    } finally {
      setRollbackPending(false);
    }
  }

  const canConfirm = summary?.status === "DRY_RUN" && !dryRunPending && !commitPending;
  const canDownload = Boolean(summary) && !downloadPending;
  const statusKey = summary?.status ?? "idle";

  return (
    <div
      className="max-w-2xl space-y-5 rounded-xl border border-[#E2E8F0] bg-[#ffffff] p-5 shadow-[0_1px_2px_rgb(15_23_42/0.04)]"
      data-testid="import-settings-panel"
    >
      <div className="space-y-1">
        <h2 className="text-base font-semibold text-ink">{t("title")}</h2>
        <p className="text-sm text-ink-muted">{t("hint")}</p>
      </div>

      <div className="space-y-2">
        <Label htmlFor="import-file-input">{t("fileLabel")}</Label>
        <input
          id="import-file-input"
          ref={inputRef}
          type="file"
          accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
          className="block w-full text-sm text-ink file:mr-3 file:rounded-lg file:border-0 file:bg-[#F1F5F9] file:px-3 file:py-2 file:text-sm file:font-medium file:text-ink hover:file:bg-[#E2E8F0]"
          data-testid="import-file-input"
          disabled={dryRunPending || commitPending}
          onChange={(e) => onFileChange(e.target.files)}
        />
        <p className="text-sm text-ink-muted">
          {file ? t("fileChosen", { name: file.name }) : t("fileNone")}
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          variant="secondary"
          disabled={!file || dryRunPending || commitPending}
          onClick={() => void onDryRunClick()}
          data-testid="import-dry-run"
        >
          {dryRunPending ? t("dryRunRunning") : t("dryRun")}
        </Button>

        <Button
          type="button"
          variant="secondary"
          disabled={!canDownload}
          onClick={() => void onDownloadReview()}
          data-testid="import-download-review"
        >
          {t("downloadReview")}
        </Button>

        {summary?.status === "COMMITTED" || reviewTotal > 0 ? (
          <Button
            type="button"
            variant="secondary"
            onClick={() => setReviewOpen(true)}
            data-testid="import-manual-entry"
          >
            {t("manualEntry")}
            <SoftPill className="ml-2" data-testid="import-manual-entry-total">
              {reviewTotal}
            </SoftPill>
          </Button>
        ) : null}

        <Button
          type="button"
          variant="primary"
          disabled={!canConfirm}
          onClick={() => void onConfirm()}
          data-testid="import-confirm"
        >
          {commitPending ? t("confirmRunning") : t("confirm")}
        </Button>
      </div>

      <p className="text-sm text-ink-muted" data-testid="import-status" role="status">
        {t(`status.${statusKey}`)}
      </p>

      {summary ? (
        <div className="space-y-2 text-sm" data-testid="import-summary" role="status">
          <p className="font-medium text-ink">
            {t("summary", {
              clients: summary.stats.clientsCreated,
              sites: summary.stats.sitesCreated,
              manual: summary.stats.manualReviewRows,
            })}
          </p>
          <p className="text-ink-muted">
            {t("summaryDetail", {
              created: summary.stats.clientsCreated,
              updated: summary.stats.clientsUpdated,
              skipped: summary.stats.clientsSkipped,
              sitesCreated: summary.stats.sitesCreated,
              sitesUpdated: summary.stats.sitesUpdated,
              sitesSkipped: summary.stats.sitesSkipped,
            })}
          </p>

          {summary.status === "COMMITTED" ? (
            <div className="space-y-3 rounded-lg bg-ok-bg px-4 py-3 text-ok-ink ring-1 ring-inset ring-ok-ink/15">
              <p className="font-medium">{t("committedTitle")}</p>
              <p>
                {t("committedStats", {
                  clientsCreated: summary.stats.clientsCreated,
                  sitesCreated: summary.stats.sitesCreated,
                  clientsUpdated: summary.stats.clientsUpdated,
                  sitesUpdated: summary.stats.sitesUpdated,
                })}
              </p>
              <Button
                type="button"
                variant="secondary"
                disabled={rollbackPending}
                onClick={() => void onRollback()}
                data-testid="import-rollback"
              >
                {rollbackPending ? t("rollbackRunning") : t("rollback")}
              </Button>
            </div>
          ) : null}
        </div>
      ) : null}

      <ImportReviewDrawer
        open={reviewOpen}
        onOpenChange={setReviewOpen}
        onTotalChange={setReviewTotal}
      />
    </div>
  );
}
