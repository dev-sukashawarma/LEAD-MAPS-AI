export const INVESTOR_SECTORS = [
  { id: 'fnb', label: 'F&B (makanan & minuman)' },
  { id: 'general', label: 'Umum (semua sektor)' },
] as const

export type InvestorSectorId = (typeof INVESTOR_SECTORS)[number]['id']

/**
 * Preset investor types per sector. Queries are what Google Maps matches on, so
 * they describe the investor (firm/office), not the sector's shops.
 */
export const INVESTOR_TYPES = [
  { id: 'fnb_vc', sector: 'fnb', label: 'VC F&B', query: 'food and beverage venture capital' },
  { id: 'foodtech_vc', sector: 'fnb', label: 'VC Food Tech', query: 'food tech venture capital' },
  { id: 'fnb_pe', sector: 'fnb', label: 'Private Equity F&B', query: 'food and beverage private equity firm' },
  { id: 'franchise', sector: 'fnb', label: 'Investor Waralaba', query: 'franchise investment company' },
  { id: 'restaurant_group', sector: 'fnb', label: 'Grup Restoran / Holding F&B', query: 'restaurant group holding company office' },
  { id: 'hospitality', sector: 'fnb', label: 'Investasi Hospitality', query: 'hospitality investment company' },
  { id: 'fnb_angel', sector: 'fnb', label: 'Angel Investor F&B', query: 'angel investor food business' },
  { id: 'food_incubator', sector: 'fnb', label: 'Inkubator F&B', query: 'food business incubator accelerator' },
  { id: 'venture_capital', sector: 'general', label: 'Venture Capital', query: 'venture capital firm' },
  { id: 'private_equity', sector: 'general', label: 'Private Equity', query: 'private equity firm' },
  { id: 'angel', sector: 'general', label: 'Angel Investor', query: 'angel investor network' },
  { id: 'family_office', sector: 'general', label: 'Family Office', query: 'family office' },
  { id: 'investment_firm', sector: 'general', label: 'Investment Firm', query: 'investment company' },
  { id: 'accelerator', sector: 'general', label: 'Inkubator & Akselerator', query: 'startup accelerator incubator' },
] as const

/** Types ticked by default when a sector is chosen. */
export const DEFAULT_INVESTOR_TYPES: Record<InvestorSectorId, InvestorTypeId[]> = {
  fnb: ['fnb_vc', 'fnb_pe', 'franchise', 'restaurant_group'],
  general: ['venture_capital', 'private_equity', 'angel', 'family_office'],
}

export type InvestorTypeId = (typeof INVESTOR_TYPES)[number]['id']

export const INVESTOR_TYPE_IDS = INVESTOR_TYPES.map((t) => t.id) as [InvestorTypeId, ...InvestorTypeId[]]

/**
 * Google place types that show up for "investment" queries but are not
 * investors (retail banking, ATMs, insurance, accountants, ...).
 */
export const INVESTOR_EXCLUDED_TYPES = [
  'bank',
  'atm',
  'insurance_agency',
  'accounting',
  'real_estate_agency',
  'lawyer',
  'post_office',
  'store',
  'restaurant',
  // F&B outlets match F&B investor queries but are not investors.
  'cafe',
  'coffee_shop',
  'bakery',
  'bar',
  'meal_takeaway',
  'meal_delivery',
  'fast_food_restaurant',
  'lodging',
  'hotel',
  'car_dealer',
  // Consultants, venues and schools also answer "investment" and "F&B business" queries.
  'consultant',
  'convention_center',
  'event_venue',
  'wedding_venue',
  'banquet_hall',
  'school',
  'university',
  'shopping_mall',
  'travel_agency',
]

/**
 * Names and Google categories of places that are not investors although they use the words:
 * brokers and futures/forex/stock trading, trading classes and communities, consultants,
 * lenders and insurers, venues and malls.
 */
export const INVESTOR_EXCLUDED_NAMES =
  /\b(futures|berjangka|forex|pialang|broker|sekuritas|securities|trading|trader|saham|crypto|kripto|belajar|kursus|academy|akademi|sekolah|training|pelatihan|edukasi|komunitas|community|konsultan|consultant|consulting|konsultasi|asuransi|insurance|koperasi|leasing|pinjaman|pinjol|gadai|kredit|convention|konvensi|event|wedding|mall|apartemen|apartment)\b/i

export function investorQueries(
  ids: readonly InvestorTypeId[],
  custom: readonly string[] = [],
): { keyword: string; keywords: string[] } {
  const chosen = INVESTOR_TYPES.filter((t) => ids.includes(t.id))
  // Typed types are searched as written; duplicates (any case) are dropped.
  const typed: string[] = []
  for (const raw of custom) {
    const term = raw.trim().replace(/\s+/g, ' ')
    if (term && !typed.some((t) => t.toLowerCase() === term.toLowerCase())) typed.push(term)
  }
  return {
    keyword: `Investor: ${[...chosen.map((t) => t.label), ...typed].join(', ')}`,
    keywords: [...chosen.map((t) => t.query), ...typed],
  }
}
