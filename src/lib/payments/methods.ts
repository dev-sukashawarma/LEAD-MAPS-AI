/** Payment methods offered at checkout: BCA through iPaymu, everything else through Midtrans. */

export type PaymentMethodId = 'qris' | 'bca' | 'bni' | 'bri' | 'mandiri' | 'permata' | 'cimb'
export type Gateway = 'ipaymu' | 'midtrans'

export type PaymentMethod = {
  id: PaymentMethodId
  label: string
  /** Small line under the label. */
  note?: string
  icon: string
  group: 'qr' | 'va'
  gateway: Gateway
}

export const PAYMENT_METHODS: PaymentMethod[] = [
  { id: 'qris', label: 'QRIS', note: 'GoPay, DANA, OVO, ShopeePay, LinkAja, dan semua m-banking', icon: '/icon_bank/qris.jpeg', group: 'qr', gateway: 'midtrans' },
  { id: 'bca', label: 'BCA Virtual Account', icon: '/icon_bank/bca.jpeg', group: 'va', gateway: 'ipaymu' },
  { id: 'bni', label: 'BNI Virtual Account', icon: '/icon_bank/bni.jpeg', group: 'va', gateway: 'midtrans' },
  { id: 'bri', label: 'BRI Virtual Account', icon: '/icon_bank/bri.jpeg', group: 'va', gateway: 'midtrans' },
  { id: 'mandiri', label: 'Mandiri Bill Payment', icon: '/icon_bank/mandiri.jpeg', group: 'va', gateway: 'midtrans' },
  { id: 'permata', label: 'Permata Virtual Account', icon: '/icon_bank/permata_bank.jpeg', group: 'va', gateway: 'midtrans' },
  { id: 'cimb', label: 'CIMB Niaga Virtual Account', icon: '/icon_bank/cimb.jpeg', group: 'va', gateway: 'midtrans' },
]

export const paymentMethod = (id: string): PaymentMethod | undefined => PAYMENT_METHODS.find((m) => m.id === id)
