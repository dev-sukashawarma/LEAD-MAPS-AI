/** Buyer details from the checkout form; shared by the browser form and the API. */

export type BuyerFields = { name: string; email: string; phone: string }
export type BuyerErrors = Partial<Record<keyof BuyerFields, string>>

/** "0812-3456 7890" or "+62 812..." → "6281234567890"; null when it is not a phone number. */
export function normalizePhone(input: string): string | null {
  let digits = input.replace(/\D/g, '')
  if (digits.startsWith('0')) digits = `62${digits.slice(1)}`
  else if (digits.startsWith('8')) digits = `62${digits}`
  return /^\d{10,15}$/.test(digits) ? digits : null
}

export function validateBuyer(f: BuyerFields): BuyerErrors {
  const errors: BuyerErrors = {}
  if (f.name.trim().length < 2 || f.name.trim().length > 100) errors.name = 'Isi nama lengkapmu'
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(f.email.trim()) || f.email.length > 200) errors.email = 'Alamat email belum benar'
  if (!normalizePhone(f.phone)) errors.phone = 'Nomor WhatsApp belum benar, contoh 0812xxxxxxxx'
  return errors
}
