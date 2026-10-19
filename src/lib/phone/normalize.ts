import { parsePhoneNumberFromString, type CountryCode } from 'libphonenumber-js/max'

export type PhoneType = 'mobile' | 'fixed_line' | 'fixed_line_or_mobile' | 'unknown'

const TYPE_MAP: Record<string, PhoneType> = {
  MOBILE: 'mobile',
  FIXED_LINE: 'fixed_line',
  FIXED_LINE_OR_MOBILE: 'fixed_line_or_mobile',
}

export function normalizePhone(
  raw: string | null | undefined,
  country: string,
): { e164: string | null; type: PhoneType } {
  if (!raw) return { e164: null, type: 'unknown' }
  const parsed = parsePhoneNumberFromString(raw, country.toUpperCase() as CountryCode)
  if (!parsed || !parsed.isValid()) return { e164: null, type: 'unknown' }
  const type = TYPE_MAP[parsed.getType() ?? ''] ?? 'unknown'
  return { e164: parsed.number, type }
}