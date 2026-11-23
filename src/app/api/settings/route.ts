import { NextResponse } from 'next/server'
import { getDb } from '@/lib/db/client'
import { normalizePhone } from '@/lib/phone/normalize'
import { releaseDeferredSends } from '@/lib/queue/release'
import { getSettings, publicSettings, settingsConflict, settingsPatchSchema, updateSettings } from '@/lib/settings/repo'
import { accountWithPhone } from '@/lib/wa-accounts/repo'

export async function GET() {
  return NextResponse.json(publicSettings(getSettings(await getDb())))
}

export async function PATCH(req: Request) {
  const body = await req.json().catch(() => null)
  const parsed = settingsPatchSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: 'Data pengaturan tidak valid' }, { status: 400 })
  }
  const db = await getDb()
  if (parsed.data.ownerAlertPhone !== undefined) {
    const raw = parsed.data.ownerAlertPhone?.trim()
    if (!raw) {
      parsed.data.ownerAlertPhone = null
    } else {
      const phone = normalizePhone(raw, 'ID')
      if (!phone.e164) return NextResponse.json({ error: 'Nomor WhatsApp notifikasi tidak valid. Contoh: 0812 3456 7890' }, { status: 400 })
      if (accountWithPhone(db, phone.e164)) {
        return NextResponse.json({ error: 'Itu salah satu nomor WhatsApp yang tersambung ke aplikasi. Isi nomor pribadimu.' }, { status: 400 })
      }
      parsed.data.ownerAlertPhone = phone.e164
    }
  }
  const before = getSettings(db)
  const conflict = settingsConflict({ ...before, ...parsed.data })
  if (conflict) return NextResponse.json({ error: conflict }, { status: 400 })
  const updated = updateSettings(db, parsed.data)
  // New sending hours or daily cap settings apply to what is already queued, not only to new batches.
  if (
    updated.sendAnytime !== before.sendAnytime ||
    updated.startHour !== before.startHour ||
    updated.endHour !== before.endHour ||
    updated.unlimitedDaily !== before.unlimitedDaily ||
    updated.dailyCap !== before.dailyCap
  ) {
    releaseDeferredSends(db)
  }
  return NextResponse.json(publicSettings(updated))
}