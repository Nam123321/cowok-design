// @story 04.1, 05.1, 05.3, 05.4, 06.3, 17.2
// @implements AC-01, AC-03 (Dual-Pane Slide Currency & Locale Formatting Helpers)
import { useFormatter } from "../../../hooks/useFormatter";
import { useTranslation } from "../../../hooks/useTranslation";
import { normalizeFixtureRef } from "../../../lib/validations/screen-fixture";

export function resolveSlideFormattedAmount(
  rawKpi: string | number,
  _locale: string,
  formatCurrency: (n: number, c?: string) => string,
  currency?: string
): string {
  return typeof rawKpi === "number" ? formatCurrency(Number(rawKpi), currency) : String(rawKpi);
}

export function useFormattedLocaleHelpers() {
  const { t, locale } = useTranslation();
  const { formatCurrency } = useFormatter({ locale });
  return { t, locale, formatCurrency, normalizeFixtureRef };
}
