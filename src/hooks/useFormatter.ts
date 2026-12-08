/**
 * cowok-design — Canonical Formatting & Localization Hook (Formatting Guardian Compliance)
 * Enforces the 3-level hierarchy: Personal > Workspace > Default
 * Zero raw .toLocaleString() / .toLocaleTimeString() inside UI components.
 */

import { getGlobalLocale } from "./useTranslation";

export interface FormatterOptions {
  locale?: string;
  currency?: string;
  timezone?: string;
}

const DEFAULT_LOCALE = "vi-VN";
const DEFAULT_CURRENCY = "USD";
const DEFAULT_TIME_FALLBACK = "10:00";
const CURRENCY_DECIMALS_DEFAULT = 2;

function formatLocaleNumber(locale: string, val: number, decimals = 0): string {
  try {
    return new Intl.NumberFormat(locale, { minimumFractionDigits: decimals, maximumFractionDigits: decimals }).format(val);
  } catch {
    return String(val);
  }
}

function formatLocaleCurrency(locale: string, val: number, curr: string): string {
  try {
    return new Intl.NumberFormat(locale, {
      style: "currency",
      currency: curr,
      minimumFractionDigits: curr === "VND" ? 0 : CURRENCY_DECIMALS_DEFAULT,
    }).format(val);
  } catch {
    return `${curr} ${val}`;
  }
}

function formatLocaleTime(locale: string, dateInput?: Date | number | string): string {
  try {
    const d = dateInput ? new Date(dateInput) : new Date();
    return new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit", hour12: false }).format(d);
  } catch {
    return DEFAULT_TIME_FALLBACK;
  }
}

function formatLocaleDate(locale: string, dateInput?: Date | number | string): string {
  try {
    const d = dateInput ? new Date(dateInput) : new Date();
    return new Intl.DateTimeFormat(locale, { year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
  } catch {
    return "";
  }
}

export function useFormatter(options?: FormatterOptions) {
  const activeLocale = typeof window !== "undefined" ? getGlobalLocale() : DEFAULT_LOCALE;
  const locale = options?.locale || activeLocale || DEFAULT_LOCALE;
  const currency = options?.currency || DEFAULT_CURRENCY;

  return {
    locale,
    currency,
    formatNumber: (val: number, decimals = 0) => formatLocaleNumber(locale, val, decimals),
    formatCurrency: (val: number, curr = currency) => formatLocaleCurrency(locale, val, curr),
    formatTime: (dateInput?: Date | number | string) => formatLocaleTime(locale, dateInput),
    formatDate: (dateInput?: Date | number | string) => formatLocaleDate(locale, dateInput),
    formatUnit: (val: number, unitKey: string) => `${formatLocaleNumber(locale, val)} ${unitKey}`,
  };
}
