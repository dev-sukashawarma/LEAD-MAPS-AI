import QRCode from 'qrcode'
import type { WaAccount } from '@/lib/db/schema'
import { accountName } from './repo'

/** What the WhatsApp AI page shows for a number; the QR as an image while it waits for a scan. */
export async function accountView(a: WaAccount) {
  return {
    id: a.id,
    name: accountName(a),
    label: a.label,
    phone: a.phone,
    status: a.status,
    error: a.error,
    pendingCommand: a.command,
    qr: a.status === 'qr' && a.qr ? await QRCode.toDataURL(a.qr, { margin: 1, width: 280 }) : null,
    rawQr: a.status === 'qr' ? a.qr : null,
    pairingCode: a.pairingCode,
  }
}
