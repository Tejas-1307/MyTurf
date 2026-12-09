export type AppLanguage = 'en' | 'mr' | 'hi'

const LOCALE_MAP: Record<AppLanguage, string> = {
  en: 'en-IN',
  mr: 'mr-IN',
  hi: 'hi-IN',
}

export function normalizeLanguage(lang?: string | null): AppLanguage {
  const short = (lang || 'en').slice(0, 2).toLowerCase()
  if (short === 'mr' || short === 'hi') return short
  return 'en'
}

export function getIntlLocale(lang?: string | null): string {
  return LOCALE_MAP[normalizeLanguage(lang)]
}

/**
 * Formats INR currency using Indian numbering (en-IN / mr-IN / hi-IN).
 * Keeps monetary precision identical while respecting script display.
 */
export function formatCurrency(amount: number | string | null | undefined, lang?: string | null): string {
  const num = Number(amount ?? 0)
  if (!Number.isFinite(num)) return '₹0'
  return `₹${Math.round(num).toLocaleString(getIntlLocale(lang))}`
}

export function formatNumber(value: number | string | null | undefined, lang?: string | null): string {
  const num = Number(value ?? 0)
  if (!Number.isFinite(num)) return '0'
  return num.toLocaleString(getIntlLocale(lang))
}

export function formatDate(
  input: string | Date,
  lang?: string | null,
  options: Intl.DateTimeFormatOptions = { day: '2-digit', month: 'short', year: 'numeric' }
): string {
  const d = typeof input === 'string' ? new Date(input.length === 10 ? `${input}T00:00:00` : input) : input
  if (Number.isNaN(d.getTime())) return String(input)
  return d.toLocaleDateString(getIntlLocale(lang), options)
}

export function formatDateTime(input: string | Date, lang?: string | null): string {
  const d = typeof input === 'string' ? new Date(input) : input
  if (Number.isNaN(d.getTime())) return String(input)
  return d.toLocaleString(getIntlLocale(lang), {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
}

export function formatTime(input: string | Date, lang?: string | null): string {
  const d = typeof input === 'string' ? new Date(input) : input
  if (Number.isNaN(d.getTime())) return String(input)
  return d.toLocaleTimeString(getIntlLocale(lang), { hour: '2-digit', minute: '2-digit' })
}
