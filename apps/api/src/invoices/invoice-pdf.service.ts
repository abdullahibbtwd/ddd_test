import { Inject, Injectable } from "@nestjs/common";
import {
  amountInWordsBg,
  cityFromAddress,
  DocumentType,
  ErrorCode,
  InvoiceStatus,
  isProvisionalInvoiceNumber,
  todayInSofia,
  vatBreakdown,
} from "@ddcrm/shared";
import { dateToIsoDate } from "../common/date-string";
import { AppException } from "../common/errors/app.exception";
import { loadCompanyProfileOrThrow } from "../company-profile/company-profile.service";
import type { CompanyProfile } from "../generated/prisma/client";
import { PdfService } from "../pdf/pdf.service";
import { PrismaService } from "../prisma/prisma.service";

export type InvoicePdfStamp = "ОРИГИНАЛ" | "КОПИЕ";

const PAYMENT_METHOD_LABELS_BG: Record<string, string> = {
  CASH: "В брой",
  BANK_TRANSFER: "Банков превод",
  CARD: "Карта",
  OTHER: "Друго",
};

/** YYYY-MM-DD → dd.mm.yyyy (Bulgarian display format). */
export function formatDateBg(isoDate: string): string {
  const [y, m, d] = isoDate.split("-");
  return `${d}.${m}.${y}`;
}

const LINES_PER_PAGE = 20;

type PdfInvoiceRow = {
  id: string;
  number: string | null;
  status: string;
  documentType: string;
  issuedAt: Date | null;
  /** DATE column (UTC midnight) — printed as «Дата на падеж». */
  dueDate?: Date | null;
  clientId?: string;
  clientLegalName: string | null;
  clientEik: string | null;
  clientVatNumber: string | null;
  clientRegisteredAddress: string | null;
  clientLegalRepresentative: string | null;
  clientEmail: string | null;
  clientPhone: string | null;
  supplierName?: string | null;
  supplierEik?: string | null;
  supplierVat?: string | null;
  supplierAddress?: string | null;
  supplierIban?: string | null;
  currency: string;
  netAmount: { toString(): string };
  vatAmount: { toString(): string };
  grossAmount: { toString(): string };
  creditNoteReason: string | null;
  referencesInvoiceId: string | null;
  lines: Array<{
    lineNo: number;
    description: string;
    quantity: { toString(): string };
    unitPrice: { toString(): string };
    vatRate: { toString(): string };
    lineTotal: { toString(): string };
    vatAmount: { toString(): string };
    vatBasis?: string | null;
  }>;
};

@Injectable()
export class InvoicePdfService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(PdfService) private readonly pdf: PdfService,
  ) {}

  async renderById(invoiceId: string, copy: boolean): Promise<Buffer> {
    const row = await this.prisma.invoice.findUnique({
      where: { id: invoiceId },
      include: { lines: { orderBy: { lineNo: "asc" } } },
    });
    if (!row) {
      throw new AppException(ErrorCode.INVOICE_NOT_FOUND, "Invoice not found");
    }
    if (
      (row.status !== InvoiceStatus.ISSUED &&
        row.status !== InvoiceStatus.CANCELLED_BY_CREDIT_NOTE) ||
      isProvisionalInvoiceNumber(row.number)
    ) {
      throw new AppException(ErrorCode.NOT_FOUND, "PDF available only for issued documents");
    }
    return this.renderFromRow(row as unknown as PdfInvoiceRow, copy ? "КОПИЕ" : "ОРИГИНАЛ");
  }

  async renderFromRow(row: PdfInvoiceRow, stamp: InvoicePdfStamp): Promise<Buffer> {
    try {
      const profile = await loadCompanyProfileOrThrow(this.prisma);
      // D12: the client's preferred payment method (live value; omitted when unset).
      let paymentMethod: string | null = null;
      if (row.clientId) {
        const client = await this.prisma.client.findUnique({
          where: { id: row.clientId },
          select: { preferredPaymentMethod: true },
        });
        paymentMethod = client?.preferredPaymentMethod ?? null;
      }
      const html = this.buildHtml(row, stamp, profile, paymentMethod);
      return await this.pdf.fromHtml(html);
    } catch (error) {
      if (error instanceof AppException) throw error;
      throw new AppException(ErrorCode.PDF_RENDER_FAILED, "PDF render failed", {
        cause: error instanceof Error ? error.message : String(error),
      });
    }
  }

  private documentTitle(documentType: string): string {
    switch (documentType) {
      case DocumentType.CREDIT_NOTE:
        return "Кредитно известие";
      case DocumentType.DEBIT_NOTE:
        return "Дебитно известие";
      default:
        return "Фактура";
    }
  }

  private formatMoney(value: { toString(): string } | string): string {
    const n = Number(value.toString());
    return n.toFixed(2);
  }

  /** Issue timestamp → Sofia calendar day, dd.mm.yyyy. */
  private formatDate(value: Date | null): string {
    if (!value) return "—";
    return formatDateBg(todayInSofia(value));
  }

  /** DATE column → dd.mm.yyyy. */
  private formatDateOnly(value: Date | null | undefined): string | null {
    if (!value) return null;
    return formatDateBg(dateToIsoDate(value));
  }

  private buildHtml(
    row: PdfInvoiceRow,
    stamp: InvoicePdfStamp,
    profile: CompanyProfile,
    paymentMethod: string | null,
  ): string {
    const dueDateText = this.formatDateOnly(row.dueDate);
    const paymentMethodText =
      (paymentMethod ? PAYMENT_METHOD_LABELS_BG[paymentMethod] : null) ?? "Банков превод";
    const supplierName = row.supplierName ?? "";
    const supplierEik = row.supplierEik ?? "";
    const supplierVat = row.supplierVat ?? "";
    const supplierAddress = row.supplierAddress ?? "";
    const supplierIban = row.supplierIban ?? "";
    const placeOfIssue = supplierAddress ? cityFromAddress(supplierAddress) : "";
    const amountWords = amountInWordsBg(this.formatMoney(row.grossAmount));
    const taxEventDate = this.formatDate(row.issuedAt);
    const lines = row.lines;
    const pages: typeof lines[] = [];
    if (lines.length === 0) {
      pages.push([]);
    } else {
      for (let i = 0; i < lines.length; i += LINES_PER_PAGE) {
        pages.push(lines.slice(i, i + LINES_PER_PAGE));
      }
    }

    const breakdown = vatBreakdown(
      lines.map((l) => ({
        amount: this.formatMoney(l.lineTotal),
        vatRate: this.formatMoney(l.vatRate),
      })),
    );

    const title = this.documentTitle(row.documentType);
    const pageBlocks = pages
      .map((pageLines, pageIndex) => {
        const isLast = pageIndex === pages.length - 1;
        const lineRows = pageLines
          .map(
            (line) => `<tr>
              <td>${line.lineNo}</td>
              <td>${escapeHtml(line.description)}${
                Number(line.vatRate.toString()) === 0 && line.vatBasis
                  ? `<div class="muted" style="font-size:10px;">Основание за 0% ДДС: ${escapeHtml(line.vatBasis)}</div>`
                  : ""
              }</td>
              <td class="amount">${this.formatMoney(line.quantity)}</td>
              <td class="amount">${this.formatMoney(line.unitPrice)}</td>
              <td class="amount">${this.formatMoney(line.vatRate)}</td>
              <td class="amount">${this.formatMoney(line.lineTotal)}</td>
              <td class="amount">${this.formatMoney(line.vatAmount)}</td>
            </tr>`,
          )
          .join("");

        const totalsBlock = isLast
          ? `
          <table>
            <tr><td>Нето</td><td class="amount">${this.formatMoney(row.netAmount)} ${row.currency}</td></tr>
            <tr><td>ДДС</td><td class="amount">${this.formatMoney(row.vatAmount)} ${row.currency}</td></tr>
            <tr><td><strong>Общо</strong></td><td class="amount"><strong>${this.formatMoney(row.grossAmount)} ${row.currency}</strong></td></tr>
          </table>
          <p><strong>Словом:</strong> ${escapeHtml(amountWords)}</p>
          <h3>Разбивка по ДДС</h3>
          <table>
            <thead><tr><th>Ставка</th><th class="amount">Нето</th><th class="amount">ДДС</th></tr></thead>
            <tbody>
              ${breakdown
                .map(
                  (g) => `<tr>
                    <td>${g.vatRate}%</td>
                    <td class="amount">${g.net}</td>
                    <td class="amount">${g.vat}</td>
                  </tr>`,
                )
                .join("")}
            </tbody>
          </table>
          ${
            row.creditNoteReason
              ? `<p><strong>Основание:</strong> ${escapeHtml(row.creditNoteReason)}</p>`
              : ""
          }
          `
          : `<p class="muted">Продължава на следваща страница…</p>`;

        return `
        <section class="invoice-page" style="${pageIndex > 0 ? "page-break-before: always;" : ""}">
          <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:24px;">
            <div>
              <h1>${escapeHtml(title)} № <span class="mono">${escapeHtml(row.number ?? "")}</span></h1>
              <p class="muted">Дата: ${this.formatDate(row.issuedAt)}</p>
              <p class="muted">Дата на данъчното събитие: ${escapeHtml(taxEventDate)}</p>
              ${
                dueDateText
                  ? `<p class="muted">Дата на падеж: ${escapeHtml(dueDateText)}</p>`
                  : ""
              }
              <p class="muted">Начин на плащане: ${escapeHtml(paymentMethodText)}</p>
              ${
                placeOfIssue
                  ? `<p class="muted">Място на издаване: ${escapeHtml(placeOfIssue)}</p>`
                  : ""
              }
              ${
                row.referencesInvoiceId
                  ? `<p class="muted">Към документ: ${escapeHtml(row.referencesInvoiceId)}</p>`
                  : ""
              }
            </div>
            <div class="stamp mono" style="font-size:18px;font-weight:600;border:2px solid #111827;padding:8px 16px;letter-spacing:0.08em;">
              ${stamp}
            </div>
          </div>

          <div style="display:flex;gap:32px;margin-top:16px;">
            <div style="flex:1;">
              <h3>Доставчик</h3>
              <p><strong>${escapeHtml(supplierName)}</strong></p>
              <p>ЕИК: <span class="mono">${escapeHtml(supplierEik)}</span></p>
              ${
                supplierVat
                  ? `<p>ДДС №: <span class="mono">${escapeHtml(supplierVat)}</span></p>`
                  : ""
              }
              <p>${escapeHtml(supplierAddress)}</p>
              <p>МОЛ: ${escapeHtml(profile.mol)}</p>
              <p>IBAN: <span class="mono">${escapeHtml(supplierIban)}</span></p>
              <p>Банка: ${escapeHtml(profile.bankName)}</p>
            </div>
            <div style="flex:1;">
              <h3>Получател</h3>
              <p><strong>${escapeHtml(row.clientLegalName ?? "")}</strong></p>
              <p>ЕИК: <span class="mono">${escapeHtml(row.clientEik ?? "")}</span></p>
              <p>ДДС №: <span class="mono">${escapeHtml(row.clientVatNumber ?? "")}</span></p>
              <p>${escapeHtml(row.clientRegisteredAddress ?? "")}</p>
              <p>МОЛ: ${escapeHtml(row.clientLegalRepresentative ?? "")}</p>
              ${
                row.clientEmail
                  ? `<p>Имейл: ${escapeHtml(row.clientEmail)}</p>`
                  : ""
              }
            </div>
          </div>

          <table>
            <thead>
              <tr>
                <th>№</th>
                <th>Описание</th>
                <th class="amount">Кол.</th>
                <th class="amount">Ед. цена</th>
                <th class="amount">ДДС %</th>
                <th class="amount">Нето</th>
                <th class="amount">ДДС</th>
              </tr>
            </thead>
            <tbody>${lineRows}</tbody>
          </table>

          ${totalsBlock}
        </section>`;
      })
      .join("\n");

    return this.pdf.renderTemplate(pageBlocks);
  }
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}
