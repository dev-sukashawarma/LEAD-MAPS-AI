import type { Db } from '@/lib/db/client'
import { getSendwiaApi, isTestLead, isTestMode } from '@/lib/sendwia/config'
import { chosenSenders, type SenderChoice } from '@/lib/sendwia/senders'
import { templatesForSenders } from '@/lib/sendwia/templates'
import { leads, type VariableSource } from '@/lib/db/schema'
import { inArray } from 'drizzle-orm'
import { startOutreach } from './start'

export type BatchInput = {
  leadIds: number[]
  templateId: number
  variables: VariableSource[]
  instructions: string
  sender: SenderChoice
  images?: string[]
}

export type BatchResult = { ok: true; value: ReturnType<typeof startOutreach> } | { ok: false; status: 400 | 502; error: string }

const refuse = (error: string, status: 400 | 502 = 400): BatchResult => ({ ok: false, status, error })

/** Checks everything a WhatsApp batch needs, then queues it. Used by the Inbox and by the shop's dashboard. */
export async function startBatch(db: Db, input: BatchInput): Promise<BatchResult> {
  const api = getSendwiaApi(db)
  const senders = chosenSenders(db, input.sender)
  if (!api || senders.length === 0) return refuse('Nomor WhatsApp yang dipilih belum terhubung')

  // A test key delivers nothing, yet each lead can get only one opener: do not use up real leads.
  if (isTestMode(db)) {
    const chosen = db.select({ placeId: leads.placeId }).from(leads).where(inArray(leads.id, input.leadIds.slice(0, 500))).all()
    if (input.leadIds.length > 500 || !chosen.every(isTestLead)) {
      return refuse('API key SendWia masih Mode Uji: pesan tidak benar-benar terkirim. Pakai "Tes ke nomor sendiri", atau ganti ke kunci Mode Live.')
    }
  }

  // Read again from SendWia: the text and approval must be what Meta has now, not what the page showed.
  let template
  try {
    template = (await templatesForSenders(api, senders.map((s) => s.providerId))).find((t) => t.id === input.templateId)
  } catch (err) {
    console.error('Checking the SendWia template failed:', err)
    return refuse('Template tidak bisa dicek ke SendWia. Coba lagi sebentar.', 502)
  }
  if (!template) return refuse('Template ini tidak tersedia atau belum disetujui Meta untuk nomor yang dipilih')
  if (template.unsupported) return refuse(template.unsupported)
  if (input.variables.length !== template.keys.length) return refuse('Isi semua variabel template')

  const { id, name, language, body, keys } = template
  return {
    ok: true,
    value: startOutreach(db, {
      leadIds: input.leadIds,
      template: { id, name, language, body, keys },
      variables: input.variables,
      instructions: input.instructions,
      waAccountIds: senders.map((s) => s.id),
      images: input.images,
    }),
  }
}
