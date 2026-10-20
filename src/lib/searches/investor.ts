export const INVESTOR_TYPES = [
  { id: 'venture_capital', label: 'Venture Capital', query: 'venture capital firm' },
  { id: 'private_equity', label: 'Private Equity', query: 'private equity firm' },
  { id: 'angel', label: 'Angel Investor', query: 'angel investor network' },
  { id: 'family_office', label: 'Family Office', query: 'family office' },
  { id: 'investment_firm', label: 'Investment Firm', query: 'investment company' },
  { id: 'accelerator', label: 'Inkubator & Akselerator', query: 'startup accelerator incubator' },
] as const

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
  'lodging',
  'car_dealer',
]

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
