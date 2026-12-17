/**
 * Official one-page A4 protocol „Протокол за ДДД обработка“.
 * Labels follow the paper form. Empty service columns stay as empty cells.
 */

export type ProtocolColumnKey = "insect" | "rodent" | "disinfection";

export type ProtocolProductLine = {
  /** Null follows the visit treatment type. */
  serviceType: string | null;
  name: string;
  activeSubstances: string[];
  formulation: string;
  permitNumber: string | null;
  antidote: string | null;
  ventilationPeriod: string | null;
  exposurePeriod: string | null;
  recommendations: string | null;
  quantity: string;
  unit: string;
};

export type ProtocolFormData = {
  companyName: string;
  companyAddress: string;
  companyEik: string;
  companyPhone: string | null;
  companyEmail: string | null;
  clientName: string;
  clientEik: string | null;
  clientAddress: string | null;
  clientPhone: string | null;
  siteName: string;
  siteAddress: string;
  /** Already formatted for display, or null when the site has no area. */
  siteArea: string | null;
  longTermContract: boolean;
  visitTreatmentType: string;
  /** dd.mm.yyyy */
  visitDateLabel: string;
  preparedBy: string;
  performedBy: string;
  products: ProtocolProductLine[];
};

const COLUMNS: ProtocolColumnKey[] = ["insect", "rodent", "disinfection"];

const COLUMN_HEADER: Record<ProtocolColumnKey, string> = {
  insect: "Дезинсекция и дезакаризация",
  rodent: "Дератизация",
  disinfection: "Дезинфекция",
};

const FORMULATION_LABELS: Record<string, string> = {
  LIQUID: "Течност",
  POWDER: "Прах",
  GEL: "Гел",
  BAIT: "Примамка",
  TRAP: "Капан",
  AEROSOL: "Аерозол",
  OTHER: "Друго",
};

const UNIT_LABELS: Record<string, string> = {
  G: "г",
  KG: "кг",
  ML: "мл",
  L: "л",
  PIECE: "бр.",
};

const INSECT_PESTS: Array<[string, string]> = [
  ["хлебарки", "мухи"],
  ["мравки", "комари"],
  ["бълхи", "оси"],
  ["дървеници", "кърлежи"],
  ["други (опишете)", ""],
];

const RODENT_PESTS = ["сив плъх", "черен плъх", "домашна мишка", "други (опишете)"];

const DISINFECTION_SPECTRUM = [
  "бактерицидно",
  "фунгицидно",
  "спороцидно",
  "вирусоцидно",
  "алгицидно",
];

export function formatProtocolDate(isoDate: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(isoDate);
  if (!match) return isoDate;
  return `${match[3]}.${match[2]}.${match[1]}`;
}

export function formatProtocolArea(raw: string | null | undefined): string | null {
  if (raw == null || raw.trim() === "") return null;
  const n = Number(raw);
  if (!Number.isFinite(n)) return raw.trim();
  return new Intl.NumberFormat("bg-BG", { maximumFractionDigits: 2 }).format(n);
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function columnFor(serviceType: string | null, visitTreatmentType: string): ProtocolColumnKey | null {
  const type = serviceType ?? visitTreatmentType;
  if (type === "INSECT_CONTROL") return "insect";
  if (type === "RODENT_CONTROL") return "rodent";
  if (type === "DISINFECTION") return "disinfection";
  return null;
}

function formatQuantity(quantity: string, unit: string): string {
  const normalized = quantity.replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "");
  return `${normalized} ${UNIT_LABELS[unit] ?? unit}`;
}

function joinLines(parts: string[]): string {
  const filled = parts.map((part) => part.trim()).filter((part) => part !== "");
  return filled.map((part) => escapeHtml(part)).join("<br>");
}

function box(checked: boolean, id?: string): string {
  const mark = checked ? "box on" : "box";
  const attr = id ? ` data-check="${id}"` : "";
  return `<span${attr} class="${mark}"></span>`;
}

function pestCell(label: string): string {
  if (label === "") return "<td></td>";
  return `<td>${box(false)}${escapeHtml(label)}</td>`;
}

function insectGrid(): string {
  const rows = INSECT_PESTS.map(
    ([left, right]) => `<tr>${pestCell(left)}${pestCell(right)}</tr>`,
  ).join("");
  return `<table class="checks">${rows}</table>`;
}

function pestList(labels: string[]): string {
  const rows = labels.map((label) => `<tr>${pestCell(label)}</tr>`).join("");
  return `<table class="checks">${rows}</table>`;
}

function field(label: string, value: string | null | undefined): string {
  const text = value?.trim() ?? "";
  return `<span class="lbl">${label}</span>${text ? ` ${escapeHtml(text)}` : ""}`;
}

type ColumnText = Record<ProtocolColumnKey, string>;

function emptyColumns(): ColumnText {
  return { insect: "", rodent: "", disinfection: "" };
}

function valueCells(rowId: string, values: ColumnText): string {
  return COLUMNS.map(
    (column) => `<td class="val" data-cell="${rowId}-${column}">${values[column]}</td>`,
  ).join("");
}

function dataRow(num: string, label: string, rowId: string, values: ColumnText): string {
  return `<tr><td class="num">${num}</td><td class="field">${label}</td>${valueCells(rowId, values)}</tr>`;
}

function groupedText(
  grouped: Record<ProtocolColumnKey, ProtocolProductLine[]>,
  pick: (product: ProtocolProductLine) => string | null | undefined,
): ColumnText {
  const out = emptyColumns();
  for (const column of COLUMNS) {
    out[column] = joinLines(grouped[column].map((product) => pick(product) ?? ""));
  }
  return out;
}

export function buildProtocolHtml(data: ProtocolFormData): string {
  const grouped: Record<ProtocolColumnKey, ProtocolProductLine[]> = {
    insect: [],
    rodent: [],
    disinfection: [],
  };
  for (const product of data.products) {
    const column = columnFor(product.serviceType, data.visitTreatmentType);
    if (column) grouped[column].push(product);
  }

  const contact = [
    data.companyAddress.trim(),
    `GSM: ${(data.companyPhone ?? "").trim()}`,
    `e-mail: ${(data.companyEmail ?? "").trim()}`,
  ]
    .filter((part) => part !== "")
    .join(", ");

  const names = groupedText(grouped, (product) => product.name);
  const permits = groupedText(grouped, (product) => product.permitNumber);
  const formulations = groupedText(
    grouped,
    (product) => FORMULATION_LABELS[product.formulation] ?? product.formulation,
  );
  const substances = groupedText(grouped, (product) =>
    product.activeSubstances.map((item) => item.trim()).filter(Boolean).join(", "),
  );
  const quantities = groupedText(grouped, (product) =>
    formatQuantity(product.quantity, product.unit),
  );
  const exposure = groupedText(grouped, (product) => product.exposurePeriod);
  const ventilation = groupedText(grouped, (product) => product.ventilationPeriod);
  const antidotes = groupedText(grouped, (product) => product.antidote);
  const recommendations = groupedText(grouped, (product) => product.recommendations);
  const blank = emptyColumns();

  return `<style>
.protocol{font-family:Inter,sans-serif;font-size:7.5px;line-height:1.15;color:#111}
.protocol table{width:100%;border-collapse:collapse;margin:0}
.protocol th,.protocol td{border:0.4pt solid #111;padding:1px 2px;vertical-align:middle;text-align:left;font-size:7.5px;font-weight:400;text-transform:none;letter-spacing:0;color:#111;line-height:1.15}
.protocol .letterhead{text-align:center;margin:0 0 3px}
.protocol .letterhead .name{font-size:11px;font-weight:700;line-height:1.2}
.protocol .letterhead .sub{font-size:8px;margin-top:1px}
.protocol .letterhead .title{font-size:11px;font-weight:700;margin-top:2px}
.protocol .parties{margin-bottom:2px}
.protocol .parties th{font-weight:700;font-size:6.5px;text-align:center;vertical-align:middle}
.protocol .lbl{font-weight:600}
.protocol .box{display:inline-block;width:6px;height:6px;border:0.6px solid #111;margin:0 2px 0 0;vertical-align:-1px;background:#fff}
.protocol .box.on{background:#111}
.protocol .order td{font-weight:600}
.protocol table.main{margin-top:2px}
.protocol table.main thead th{font-weight:700;text-align:center;font-size:6.5px;vertical-align:middle}
.protocol td.num{width:4%;text-align:center;font-weight:700;white-space:nowrap}
.protocol td.field{width:32%}
.protocol td.val{width:21.3%;font-weight:700}
.protocol td.pests{padding:0;width:21.3%;vertical-align:top}
.protocol table.checks{height:100%}
.protocol table.checks td{border:0.3pt solid #111;padding:0 1px;font-size:6.5px;font-weight:400}
.protocol .note{font-size:6.5px;margin:2px 0 1px}
.protocol table.signs{margin-top:1px}
.protocol table.signs td{height:16px;vertical-align:bottom}
</style>
<section class="protocol">
  <header class="letterhead">
    <div class="name">${escapeHtml(data.companyName)}</div>
    <div class="sub">${escapeHtml(contact)}</div>
    <div class="title">Протокол за ДДД обработка</div>
  </header>
  <table class="parties">
    <tr>
      <th>Данни за извършителя на ДДД обработката</th>
      <th>Данни за заявителя на извършената ДДД обработка</th>
      <th>Данни за обекта, в който е извършена ДДД обработката</th>
    </tr>
    <tr>
      <td>${field("Име:", data.companyName)}</td>
      <td>${field("Име:", data.clientName)}</td>
      <td>${field("Име:", data.siteName)}</td>
    </tr>
    <tr>
      <td>${field("ЕИК:", data.companyEik)}</td>
      <td>${field("ЕИК:", data.clientEik)}</td>
      <td></td>
    </tr>
    <tr>
      <td>${field("Адрес:", data.companyAddress)}</td>
      <td>${field("Адрес:", data.clientAddress)}</td>
      <td>${field("Адрес:", data.siteAddress)}</td>
    </tr>
    <tr>
      <td>${field("Телефон:", data.companyPhone)}</td>
      <td>${field("Телефон:", data.clientPhone)}</td>
      <td>${field("Обща площ (m²):", data.siteArea)}</td>
    </tr>
  </table>
  <table class="order">
    <tr>
      <td style="width:34%">Обработката е по:</td>
      <td>${box(!data.longTermContract, "one-off")}еднократна заявка</td>
      <td>${box(data.longTermContract, "contract")}дългосрочен договор</td>
    </tr>
  </table>
  <table class="main">
    <thead>
      <tr>
        <th>№</th>
        <th>Данни за извършените в обекта ДДД обработки</th>
        ${COLUMNS.map((column) => `<th>${COLUMN_HEADER[column]}</th>`).join("")}
      </tr>
    </thead>
    <tbody>
      <tr>
        <td class="num">1.</td>
        <td class="field">Вид на вредителите, срещу които е извършена обработката/спектър на действие при дезинфектантите</td>
        <td class="pests">${insectGrid()}</td>
        <td class="pests">${pestList(RODENT_PESTS)}</td>
        <td class="pests">${pestList(DISINFECTION_SPECTRUM)}</td>
      </tr>
      ${dataRow("2.", "Обработена площ (m²)", "2", blank)}
      ${dataRow("3.", "Вид на обработените площи/помещения/повърхности:", "3", blank)}
      ${dataRow("4.", "Вид на обработката (механична, физична, биологична, химична с биоцидни препарати):", "4", blank)}
      ${dataRow("5.", "Наименование и брой на използваните нехимични средства. Брой и вид (убиващи, живоловни, лепливи) на използваните капани *", "5", blank)}
      ${dataRow("6.", "Търговско наименование на биоцида", "6", names)}
      ${dataRow("7.", "Номер на разрешението за пускане на пазара на биоцида:", "7", permits)}
      ${dataRow("8.", "Формулация на биоцида", "8", formulations)}
      ${dataRow("9.", "Наименование на активните вещества и концентрацията им в състава на биоцида:", "9", substances)}
      ${dataRow("10.", "Информация за работен разтвор – концентрация и разходна норма:", "10", blank)}
      ${dataRow("11.", "Общо количество изразходван препарат/работен разтвор. Брой на поставените/заредени дератизационни кутии* и количеството родентицид, заложено в една дератизационна кутия (g).", "11", quantities)}
      <tr>
        <td class="num">12.</td>
        <td class="field">Указания за мерки за безопасност в обекта:</td>
        <td></td><td></td><td></td>
      </tr>
      ${dataRow("12.1", "Време на въздействие на биоцида:", "12.1", exposure)}
      ${dataRow("12.2", "Достъп на хора и животни до обработените площи/повърхности. Време за проветряване на помещенията.", "12.2", ventilation)}
      ${dataRow("12.3", "Повърхности, подлежащи на забърсване/изплакване след изтичане времето на въздействие:", "12.3", blank)}
      ${dataRow("12.4", "Антидот:", "12.4", antidotes)}
      ${dataRow("12.5", "Други", "12.5", blank)}
      ${dataRow("13.", "Препоръки към заявителя за подобряване на санитарно-хигиенните и технически условия в обекта, свързани с появата и разпространението на вредители.", "13", recommendations)}
      ${dataRow("14.", "Наложили се промени и корекции на данните в протокола:", "14", blank)}
    </tbody>
  </table>
  <p class="note">*Прилага се картосхема на местоположението им в обекта.</p>
  <table class="signs">
    <tr>
      <td>Протоколът е подготвен от: ${escapeHtml(data.preparedBy)}</td>
      <td>Подпис:</td>
      <td>Дата: ${escapeHtml(data.visitDateLabel)}</td>
    </tr>
    <tr>
      <td>Обработката е извършена от: ${escapeHtml(data.performedBy)}</td>
      <td>Подпис:</td>
      <td>Дата: ${escapeHtml(data.visitDateLabel)}</td>
    </tr>
    <tr>
      <td colspan="3">Подпис на заявителя на обработката или на упълномощено от него лице: (име и фамилия)</td>
    </tr>
  </table>
</section>`;
}
