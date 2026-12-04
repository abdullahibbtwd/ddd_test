import { Role } from "@ddcrm/shared";
import { Download } from "lucide-react";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { useRouteContext } from "@tanstack/react-router";
import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { helpPdfLinksForRole, helpSectionsForRole } from "@/help/content";
import { markdownToHtml } from "@/help/markdown";
import { cn } from "@/lib/utils";

export function HelpPage() {
  const { t } = useTranslation("help");
  const { user } = useRouteContext({ from: "/_shell" });
  const sections = useMemo(() => helpSectionsForRole(user.role), [user.role]);
  const pdfs = useMemo(() => helpPdfLinksForRole(user.role), [user.role]);

  const roleLabel =
    user.role === Role.ADMIN
      ? t("role.ADMIN")
      : user.role === Role.OFFICE
        ? t("role.OFFICE")
        : t("role.FIELD");

  return (
    <div data-testid="help-page" data-help-role={user.role}>
      <PageHeader title={t("title")} description={t("description", { role: roleLabel })} />

      <div
        className="mb-8 flex flex-col gap-3 rounded-xl border border-border bg-surface p-4 sm:flex-row sm:flex-wrap sm:items-center"
        data-testid="help-pdf-links"
      >
        <Button asChild variant="primary" size="md">
          <a href={pdfs.fullHref} download data-testid="help-download-full">
            <Download aria-hidden="true" />
            {t("downloadFull")}
          </a>
        </Button>
        <Button asChild variant="secondary" size="md">
          <a href={pdfs.cheatHref} download data-testid="help-download-cheat">
            <Download aria-hidden="true" />
            {t("downloadCheat")}
          </a>
        </Button>
      </div>

      <div className="space-y-10">
        {sections.map((section) => (
          <article
            key={section.id}
            data-testid={`help-section-${section.id}`}
            data-help-group={section.group}
            className={cn(
              "help-prose max-w-3xl",
              "[&_h1]:type-page-title [&_h1]:mb-3",
              "[&_h2]:mt-6 [&_h2]:text-lg [&_h2]:font-semibold [&_h2]:text-accent",
              "[&_h3]:mt-4 [&_h3]:text-base [&_h3]:font-semibold",
              "[&_p]:mb-3 [&_p]:text-sm [&_p]:leading-relaxed [&_p]:text-ink",
              "[&_ul]:mb-3 [&_ul]:list-disc [&_ul]:space-y-1 [&_ul]:pl-5 [&_ul]:text-sm",
              "[&_ol]:mb-3 [&_ol]:list-decimal [&_ol]:space-y-1 [&_ol]:pl-5 [&_ol]:text-sm",
              "[&_li]:text-ink",
              "[&_table]:mb-4 [&_table]:w-full [&_table]:border-collapse [&_table]:text-sm",
              "[&_th]:border-b [&_th]:border-border [&_th]:px-2 [&_th]:py-2 [&_th]:text-left [&_th]:text-xs [&_th]:font-semibold [&_th]:uppercase [&_th]:tracking-wide [&_th]:text-ink-muted",
              "[&_td]:border-b [&_td]:border-border [&_td]:px-2 [&_td]:py-2 [&_td]:align-top",
              "[&_hr]:my-6 [&_hr]:border-border",
              "[&_strong]:font-semibold",
              "[&_a]:text-accent [&_a]:underline-offset-2 hover:[&_a]:underline",
              "[&_figure.help-shot]:my-5",
              "[&_figure.help-shot_img]:w-full [&_figure.help-shot_img]:rounded-lg [&_figure.help-shot_img]:border [&_figure.help-shot_img]:border-border",
              "[&_figcaption]:mt-1.5 [&_figcaption]:text-xs [&_figcaption]:text-ink-muted",
              "[&_code]:rounded [&_code]:bg-surface-subtle [&_code]:px-1 [&_code]:py-0.5 [&_code]:text-[0.9em]",
            )}
            // Content is authored markdown from docs/manual (trusted repo source).
            dangerouslySetInnerHTML={{ __html: markdownToHtml(section.markdown) }}
          />
        ))}
      </div>
    </div>
  );
}
