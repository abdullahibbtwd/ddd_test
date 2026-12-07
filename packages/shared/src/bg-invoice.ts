const ONES_MASC = ["", "един", "два", "три", "четири", "пет", "шест", "седем", "осем", "девет"];
const ONES_FEM = ["", "една", "две", "три", "четири", "пет", "шест", "седем", "осем", "девет"];
const TEENS = [
  "десет",
  "единадесет",
  "дванадесет",
  "тринадесет",
  "четиринадесет",
  "петнадесет",
  "шестнадесет",
  "седемнадесет",
  "осемнадесет",
  "деветнадесет",
];
const TENS = [
  "",
  "",
  "двадесет",
  "тридесет",
  "четиридесет",
  "петдесет",
  "шестдесет",
  "седемдесет",
  "осемдесет",
  "деветдесет",
];
const HUNDREDS = [
  "",
  "сто",
  "двеста",
  "триста",
  "четиристотин",
  "петстотин",
  "шестстотин",
  "седемстотин",
  "осемстотин",
  "деветстотин",
];

type Gender = "m" | "f";

/** 0–999 in Bulgarian. */
function triplet(n: number, gender: Gender): string {
  if (n <= 0) return "";
  const hundreds = Math.floor(n / 100);
  const rest = n % 100;
  const tens = Math.floor(rest / 10);
  const ones = rest % 10;
  const parts: string[] = [];
  if (hundreds > 0) parts.push(HUNDREDS[hundreds]!);
  if (rest >= 10 && rest <= 19) {
    parts.push(TEENS[rest - 10]!);
  } else {
    if (tens > 0) parts.push(TENS[tens]!);
    if (ones > 0) parts.push((gender === "f" ? ONES_FEM : ONES_MASC)[ones]!);
  }
  if (parts.length < 2) return parts.join(" ");
  const last = parts.pop()!;
  return `${parts.join(" ")} и ${last}`;
}

/** Non-negative integer up to 9_999_999_999. */
export function integerInWordsBg(value: number, gender: Gender = "m"): string {
  if (!Number.isInteger(value) || value < 0 || value > 9_999_999_999) {
    throw new Error(`Amount out of range: ${value}`);
  }
  if (value === 0) return "нула";

  const billions = Math.floor(value / 1_000_000_000);
  const millions = Math.floor((value % 1_000_000_000) / 1_000_000);
  const thousands = Math.floor((value % 1_000_000) / 1_000);
  const rest = value % 1_000;

  const chunks: { value: number; phrase: string }[] = [];
  if (billions > 0) {
    chunks.push({
      value: billions,
      phrase: billions === 1 ? "един милиард" : `${triplet(billions, "m")} милиарда`,
    });
  }
  if (millions > 0) {
    chunks.push({
      value: millions,
      phrase: millions === 1 ? "един милион" : `${triplet(millions, "m")} милиона`,
    });
  }
  if (thousands > 0) {
    chunks.push({
      value: thousands,
      phrase: thousands === 1 ? "хиляда" : `${triplet(thousands, "f")} хиляди`,
    });
  }
  if (rest > 0) {
    chunks.push({ value: rest, phrase: triplet(rest, gender) });
  }

  if (chunks.length === 1) return chunks[0]!.phrase;
  const last = chunks[chunks.length - 1]!;
  const head = chunks
    .slice(0, -1)
    .map((chunk) => chunk.phrase)
    .join(" ");
  const glue = last.value < 100 || last.value % 100 === 0 ? " и " : " ";
  return head + glue + last.phrase;
}

function capitalizeBg(text: string): string {
  if (!text) return text;
  return text.charAt(0).toLocaleUpperCase("bg-BG") + text.slice(1);
}

/**
 * Invoice «Словом» line. EUR is indeclinable; 1 cent uses «цент», otherwise «цента».
 * `123.45` → «Сто двадесет и три евро и четиридесет и пет цента».
 */
export function amountInWordsBg(amount: string | number): string {
  const raw = typeof amount === "number" ? amount.toFixed(2) : amount.trim().replace(",", ".");
  if (!/^-?\d+(\.\d+)?$/.test(raw)) {
    throw new Error(`Invalid amount: ${amount}`);
  }
  const negative = raw.startsWith("-");
  const abs = negative ? raw.slice(1) : raw;
  const [wholeRaw, fracRaw = "0"] = abs.split(".");
  const euros = Number(wholeRaw);
  const cents = Number((fracRaw + "00").slice(0, 2));
  let phrase = `${integerInWordsBg(euros, "m")} евро`;
  if (cents > 0) {
    const unit = cents === 1 ? "цент" : "цента";
    phrase += ` и ${integerInWordsBg(cents, "m")} ${unit}`;
  }
  if (negative) phrase = `минус ${phrase}`;
  return capitalizeBg(phrase);
}

/**
 * Place of issue from a Bulgarian registered address.
 * «гр. София 1784, бул. …» → «София». Falls back to the first segment.
 */
export function cityFromAddress(address: string): string {
  const trimmed = address.trim();
  const gr = trimmed.match(/гр\.\s*([^,\d]+)/i);
  if (gr?.[1]?.trim()) return gr[1].trim();
  const grad = trimmed.match(/град\s+([^,\d]+)/i);
  if (grad?.[1]?.trim()) return grad[1].trim();
  const first = trimmed.split(",")[0]?.trim() ?? "";
  return first || trimmed;
}
