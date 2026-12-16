import type { PaymentLinkResult } from "@ddcrm/shared";
import { useMutation, useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import {
  AlertCircle,
  CheckCircle2,
  CircleSlash,
  Clock,
  Loader2,
  Lock,
  XCircle,
} from "lucide-react";
import { useEffect, useRef, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { fetchPaySummary, PublicPayError, startPayCheckout } from "@/api/public-pay";
import { LanguageSwitcher } from "@/components/language-switcher";
import { Button } from "@/components/ui/button";
import { formatIsoDate, formatMoney } from "@/lib/format";
import { cn } from "@/lib/utils";

/** After returning from myPOS we wait for the webhook: poll every 3 s, at most ~2 min. */
const POLL_MS = 3_000;
const POLL_MAX_UPDATES = 40;

export const Route = createFileRoute("/pay/$token")({
  validateSearch: (search: Record<string, unknown>): { result?: "ok" | "cancel" } => ({
    result:
      search.result === "ok" || search.result === "cancel" ? search.result : undefined,
  }),
  component: PayPage,
});

/** myPOS checkout starts with a browser POST of signed hidden fields. */
function CheckoutForm({ checkout }: { checkout: PaymentLinkResult }) {
  const formRef = useRef<HTMLFormElement>(null);
  useEffect(() => {
    formRef.current?.submit();
  }, []);
  return (
    <form
      ref={formRef}
      method="post"
      action={checkout.checkoutUrl}
      className="hidden"
      data-testid="pay-checkout-form"
    >
      {Object.entries(checkout.fields).map(([name, value]) => (
        <input key={name} type="hidden" name={name} value={value} />
      ))}
    </form>
  );
}

function Notice({
  tone,
  icon,
  title,
  children,
  testId,
}: {
  tone: "ok" | "warn" | "info" | "bad";
  icon: ReactNode;
  title: string;
  children?: ReactNode;
  testId: string;
}) {
  return (
    <div
      role="status"
      data-testid={testId}
      className={cn(
        "flex items-start gap-3 rounded-xl px-4 py-3.5 text-sm",
        tone === "ok" && "bg-paid-bg text-paid-ink",
        tone === "warn" && "border border-warn-ink/25 bg-warn-bg text-warn-ink",
        tone === "info" && "border border-info-ink/20 bg-info-bg text-info-ink",
        tone === "bad" && "border border-bad-ink/25 bg-bad-bg text-bad-ink",
      )}
    >
      <span className="mt-0.5 shrink-0">{icon}</span>
      <div>
        <p className="font-semibold">{title}</p>
        {children ? <div className="mt-0.5 opacity-90">{children}</div> : null}
      </div>
    </div>
  );
}

function PayPage() {
  const { t } = useTranslation("pay");
  const { t: ta } = useTranslation("auth");
  const { token } = Route.useParams();
  const { result } = Route.useSearch();

  const summary = useQuery({
    queryKey: ["public-pay", token],
    queryFn: () => fetchPaySummary(token),
    retry: (count, error) =>
      !(error instanceof PublicPayError && error.status === 404) && count < 2,
    refetchInterval: (query) =>
      result === "ok" &&
      query.state.data?.state === "PAYABLE" &&
      query.state.dataUpdateCount < POLL_MAX_UPDATES
        ? POLL_MS
        : false,
  });

  const checkout = useMutation({ mutationFn: () => startPayCheckout(token) });
  const data = summary.data;
  const notFound =
    summary.error instanceof PublicPayError && summary.error.status === 404;
  const processing = result === "ok" && data?.state === "PAYABLE";
  const submitting = checkout.isPending || checkout.isSuccess;

  return (
    <div className="flex min-h-screen flex-col bg-bg">
      <header className="flex items-center justify-between px-5 py-4 sm:px-8">
        <p className="font-brand text-lg font-extrabold tracking-[0.06em] text-accent">
          {ta("productName")}
        </p>
        <LanguageSwitcher variant="pill" id="pay-language" />
      </header>

      <main className="flex flex-1 items-start justify-center px-4 pt-4 pb-12 sm:pt-10">
        <div className="w-full max-w-md space-y-4">
          {summary.isPending ? (
            <div
              className="flex justify-center py-20 text-ink-muted"
              data-testid="pay-loading"
            >
              <Loader2 className="size-6 animate-spin" aria-hidden="true" />
            </div>
          ) : notFound || summary.isError || !data ? (
            <Notice
              tone="bad"
              testId="pay-not-found"
              icon={<CircleSlash className="size-5" aria-hidden="true" />}
              title={t("notFound.title")}
            >
              {t("notFound.text")}
            </Notice>
          ) : (
            <>
              {result === "cancel" && data.state === "PAYABLE" ? (
                <Notice
                  tone="warn"
                  testId="pay-cancelled"
                  icon={<XCircle className="size-5" aria-hidden="true" />}
                  title={t("cancelled.title")}
                >
                  {t("cancelled.text")}
                </Notice>
              ) : null}
              {processing ? (
                <Notice
                  tone="info"
                  testId="pay-processing"
                  icon={<Loader2 className="size-5 animate-spin" aria-hidden="true" />}
                  title={t("processing.title")}
                >
                  {t("processing.text")}
                </Notice>
              ) : null}

              <section className="overflow-hidden rounded-2xl border border-border/90 bg-surface shadow-card-hover">
                <div className="border-b border-border/70 px-6 py-5">
                  <p className="text-xs font-semibold tracking-wide text-ink-muted uppercase">
                    {t("title")}
                  </p>
                  <h1 className="mt-1 font-mono text-2xl font-semibold tracking-tight text-ink">
                    {t("invoice", { number: data.invoiceNumber })}
                  </h1>
                </div>

                <div className="space-y-5 px-6 py-6">
                  <dl className="space-y-2 text-sm">
                    <div className="flex justify-between gap-4">
                      <dt className="text-ink-muted">{t("client")}</dt>
                      <dd
                        className="text-right font-medium text-ink"
                        data-testid="pay-client"
                      >
                        {data.clientName}
                      </dd>
                    </div>
                    {data.dueDate ? (
                      <div className="flex justify-between gap-4">
                        <dt className="text-ink-muted">{t("dueDate")}</dt>
                        <dd className="num text-ink">{formatIsoDate(data.dueDate)}</dd>
                      </div>
                    ) : null}
                  </dl>

                  {data.state === "PAID" ? (
                    <Notice
                      tone="ok"
                      testId="pay-paid"
                      icon={<CheckCircle2 className="size-6" aria-hidden="true" />}
                      title={t("paid.title")}
                    >
                      {t("paid.text")}
                    </Notice>
                  ) : data.state === "UNAVAILABLE" ? (
                    <Notice
                      tone="info"
                      testId="pay-unavailable"
                      icon={<AlertCircle className="size-5" aria-hidden="true" />}
                      title={t("unavailable.title")}
                    >
                      {t("unavailable.text")}
                    </Notice>
                  ) : (
                    <>
                      <div className="rounded-xl bg-surface-muted px-5 py-4 text-center">
                        <p className="text-xs text-ink-muted">{t("amountLabel")}</p>
                        <p
                          className="num mt-1 text-4xl font-semibold tracking-tight text-ink"
                          data-testid="pay-amount"
                        >
                          {formatMoney(Number(data.amount))}
                        </p>
                      </div>

                      <Button
                        type="button"
                        className="h-12 w-full text-base"
                        data-testid="pay-button"
                        disabled={submitting}
                        onClick={() => checkout.mutate()}
                      >
                        {submitting ? (
                          <>
                            <Loader2 className="animate-spin" aria-hidden="true" />
                            {t("starting")}
                          </>
                        ) : (
                          <>
                            <Lock aria-hidden="true" />
                            {t("payButton")}
                          </>
                        )}
                      </Button>

                      {checkout.isError ? (
                        <p
                          className="text-center text-sm text-bad-ink"
                          role="alert"
                          data-testid="pay-start-error"
                        >
                          {t("error.start")}
                        </p>
                      ) : null}
                      {checkout.data ? <CheckoutForm checkout={checkout.data} /> : null}
                    </>
                  )}
                </div>

                {data.state === "PAYABLE" ? (
                  <p className="flex items-start gap-2 border-t border-border/70 bg-surface-muted px-6 py-3.5 text-xs text-ink-muted">
                    <Lock className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
                    {t("secure")}
                  </p>
                ) : null}
              </section>

              {processing ? (
                <div className="text-center">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => void summary.refetch()}
                  >
                    <Clock aria-hidden="true" />
                    {t("processing.check")}
                  </Button>
                </div>
              ) : null}
            </>
          )}
        </div>
      </main>
    </div>
  );
}
