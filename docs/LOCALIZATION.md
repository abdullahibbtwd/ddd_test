# Localization (bg)

- **Language:** UI copy is Bulgarian (`apps/web/src/i18n/locales/bg`); `<html lang>` follows the i18n language (`bg`).
- **D14 — НЕОТ/ПОТ.** User-facing text always says «НЕОТ/ПОТ» (Cyrillic). `NEOT` / `POT` appear only in code and docs. Developer wording (`PATCH /api/...`, "reconcile") must never reach the UI.
- **D16 — terminology:** «Район / Райони» everywhere (never «Зона / Зони»).
- **D16 — dates.** `DateInput` is a masked text field (`дд/мм/гггг`, independent of the browser locale) with a native `<input type="date" lang="bg">` picker behind the calendar button. Display format elsewhere is `dd.mm.yyyy` (also in invoice PDFs).
- **D15 — numbers in forms.** Points use a text input with `inputMode="numeric"`: digits only, leading zeros collapse ("05" → 5), empty = not set, "0" is valid.
- **Statuses:** «Активен / Изтича / Изтекъл / Подновен» (agreements), «Кредитно / Дебитно» (invoice document tags), «Реверсия» (cash ledger).
