import { randomUUID } from 'node:crypto'
import { and, asc, count, eq, gte, inArray, isNull, lte, or } from 'drizzle-orm'
import { buildTemplateParams, finishCampaignIfEmpty } from '@/lib/campaigns/repo'
import { addMessage, getOrCreateConversation } from '@/lib/conversations/repo'
import { ChatgercepError } from '@/lib/chatgercep/client'
import { answersFor, noteChatgercepError } from '@/lib/chatgercep/connection'
import { openerStillDue, registerOpener, withdrawal } from '@/lib/chatgercep/handoff'
import type { Db } from '@/lib/db/client'
import { campaigns, conversations, leads, optOuts, outbox } from '@/lib/db/schema'
import { getSettings, updateSettings } from '@/lib/settings/repo'
import { SendwiaError } from '@/lib/sendwia/api'
import { isTestMode, isTestLead } from '@/lib/sendwia/config'
import { renderTemplate } from '@/lib/sendwia/templates'
import { markOptedOut } from '@/lib/leads/opt-out'
import { connectedAccounts, updateWaAccount } from '@/lib/wa-accounts/repo'
import type { WhatsAppClient } from '@/lib/whatsapp/client'
import { classifyWaError, CONNECTION_HOLD_MS, MAX_SEND_ATTEMPTS, RETRY_BACKOFF_MS } from '@/lib/whatsapp/errors'
import { isWithinWorkingHours, nextWorkingStart, pickDelayMs } from './schedule'

const DAY_MS = 24 * 60 * 60_000

/** This many different leads refused in a row means something is wrong with the batch, not with them. */
const FAILURES_BEFORE_PAUSE = 3
const failuresInARow = new WeakMap<Db, number>()

/** ChatGercep refused what it was told about one lead: look at that lead again much later. */
const REFUSED_LEAD_WAIT_MS = 30 * 60_000

export async function processOutbox(
  db: Db,
  wa: WhatsAppClient,
  now: Date = new Date(),
): Promise<{ processed: boolean }> {
  const currentSettings = getSettings(db)
  if (currentSettings.globalPause || currentSettings.aiStopped) return { processed: false }

  // Each number has its own pace and daily cap; without one the global ones apply.
  const connected = connectedAccounts(db)
  const fallback = connected[0]?.id ?? null
  const since = new Date(now.getTime() - DAY_MS)
  // Readiness is asked once per number per call, however long the queue is.
  const readiness = new Map<number | null, boolean>()
  const senderReady = (sender: number | null): boolean => {
    if (!readiness.has(sender)) readiness.set(sender, computeReady(sender))
    return readiness.get(sender)!
  }
  const computeReady = (sender: number | null): boolean => {
    const nextAllowedAt =
      sender === null ? currentSettings.nextAllowedAt : (connected.find((a) => a.id === sender)?.nextAllowedAt?.getTime() ?? null)
    if (nextAllowedAt !== null && now.getTime() < nextAllowedAt) return false
    if (currentSettings.unlimitedDaily) return true
    const fromSender =
      sender === null ? undefined : sender === fallback ? or(eq(outbox.waAccountId, sender), isNull(outbox.waAccountId)) : eq(outbox.waAccountId, sender)
    const sentLast24h =
      db.select({ n: count() }).from(outbox).where(and(eq(outbox.status, 'sent'), gte(outbox.sentAt, since), fromSender)).get()?.n ?? 0
    return sentLast24h < currentSettings.dailyCap
  }

  /** The number sends nothing before this time: the usual pace after a send, a longer wait after a connection problem. */
  const holdSender = (sender: number | null, ms: number) => {
    const until = now.getTime() + ms
    if (sender === null) updateSettings(db, { nextAllowedAt: until })
    else updateWaAccount(db, sender, { nextAllowedAt: new Date(until) })
  }
  // A test key delivers nothing: only the owner's own test contact may be "sent" to, real leads keep waiting.
  const testMode = isTestMode(db)

  // Find candidate outbox items
  const candidates = db
    .select({
      item: outbox,
      campaign: campaigns,
      lead: leads,
    })
    .from(outbox)
    .innerJoin(campaigns, eq(outbox.campaignId, campaigns.id))
    .innerJoin(leads, eq(outbox.leadId, leads.id))
    .where(
      and(
        // 'sending' at this point was cut off by a restart; its key makes repeating it safe.
        inArray(outbox.status, ['pending', 'sending']),
        lte(outbox.sendAfter, now),
        eq(campaigns.status, 'running'),
      ),
    )
    .orderBy(asc(outbox.id))
    .all()

  for (const { item, campaign, lead } of candidates) {
    // A message for a number that is offline waits for it; the others keep going.
    const sender = item.waAccountId ?? fallback
    if (item.waAccountId !== null && !connected.some((a) => a.id === item.waAccountId)) continue
    if (!senderReady(sender)) continue
    if (testMode && !isTestLead(lead)) continue

    if (!lead.phoneE164) {
      db.update(outbox).set({ status: 'failed', lastError: 'No phone number' }).where(eq(outbox.id, item.id)).run()
      finishCampaignIfEmpty(db, campaign.id)
      continue
    }

    // They may have asked to stop after they were queued, also by email or through another lead.
    if (lead.status === 'opted_out' || db.select().from(optOuts).where(eq(optOuts.phoneE164, lead.phoneE164)).get()) {
      db.update(outbox).set({ status: 'failed', lastError: 'Lead minta berhenti dihubungi', ...withdrawal(item) }).where(eq(outbox.id, item.id)).run()
      finishCampaignIfEmpty(db, campaign.id)
      continue
    }

    // Check working hours
    if (!isWithinWorkingHours(now, lead.timezone, currentSettings)) {
      if (lead.timezone) {
        const nextTime = nextWorkingStart(now, lead.timezone, currentSettings)
        db.update(outbox).set({ sendAfter: nextTime }).where(eq(outbox.id, item.id)).run()
      }
      continue
    }

    const template = campaign.template
    if (!template) {
      db.update(outbox).set({ status: 'failed', lastError: 'Batch lama tanpa template WhatsApp', ...withdrawal(item) }).where(eq(outbox.id, item.id)).run()
      finishCampaignIfEmpty(db, campaign.id)
      continue
    }

    // ChatGercep answers the leads of this number: it must know the opener before the lead can reply to it.
    const senderPhone = connected.find((a) => a.id === sender)?.phone ?? null
    const handedOver = answersFor(currentSettings, senderPhone)
    if (handedOver) {
      try {
        await registerOpener(db, { item, campaign, template, lead })
      } catch (err) {
        if (!(err instanceof ChatgercepError)) throw err
        // Nobody would answer this lead, so the opener waits. Nothing was sent: no attempt is used up.
        const reason = err.message.includes('ChatGercep') ? err.message : `ChatGercep: ${err.message}`
        const refusedKey = err.code === 'kunci_tidak_sah'
        const wait = err.rejected ? REFUSED_LEAD_WAIT_MS : CONNECTION_HOLD_MS
        db.update(outbox)
          .set({ status: 'pending', lastError: reason, ...(refusedKey ? {} : { sendAfter: new Date(now.getTime() + wait) }) })
          .where(eq(outbox.id, item.id))
          .run()
        noteChatgercepError(db, err.message)
        if (refusedKey) {
          updateSettings(db, { globalPause: true, pauseReason: `${reason.replace(/\.?$/, '.')} Ganti CHATGERCEP_KEY (atau BUSINESS_KEYS) di server, lalu lanjutkan pengiriman.` })
          return { processed: false }
        }
        if (!err.rejected) holdSender(sender, CONNECTION_HOLD_MS)
        readiness.set(sender, false) // the other numbers go on
        continue
      }
      // Meanwhile the owner may have paused, or the lead asked to stop: look again next time.
      if (!openerStillDue(db, item.id, senderPhone)) return { processed: false }
    }

    // Lock item
    const attempts = item.attempts + 1
    const idempotencyKey = item.idempotencyKey ?? randomUUID()
    db.update(outbox).set({ status: 'sending', attempts, idempotencyKey }).where(eq(outbox.id, item.id)).run()

    try {
      const params = buildTemplateParams(campaign.variableMap, lead)
      const { messageId } = await wa.sendTemplate(lead.phoneE164, { id: template.id, params }, sender, { idempotencyKey })

      // Success, recorded in one step: a reply can be read by the web app at any moment.
      db.transaction((trx) => {
        const tx = trx as unknown as Db
        tx.update(outbox)
          .set({
            status: 'sent',
            waMessageId: messageId,
            sentAt: now,
            waAccountId: sender,
            // Registered on an earlier try, but answered here after all: ChatGercep must forget it.
            ...(handedOver ? { handoffState: 'confirm' as const } : item.handoffState === 'registered' ? { handoffState: 'cancel' as const } : {}),
          })
          .where(eq(outbox.id, item.id))
          .run()

        tx.update(leads).set({ waStatus: 'contacted' }).where(eq(leads.id, lead.id)).run()

        const conv = getOrCreateConversation(tx, lead.id, now)
        // The chat stays on the number that opened it, and with who answers there.
        if (sender !== null) {
          tx.update(conversations)
            .set({ waAccountId: sender, waFromPhone: senderPhone, handledBy: handedOver ? 'chatgercep' : null })
            .where(eq(conversations.id, conv.id))
            .run()
        }
        addMessage(tx, {
          conversationId: conv.id,
          direction: 'out',
          author: 'template',
          body: renderTemplate(template, params),
          waMessageId: messageId,
          status: 'sent',
        }, now)
      })

      // Promo / product photos attached to this campaign do not go with the first message;
      // they are sent by the AI responder when the lead asks or agrees to see them.

      failuresInARow.delete(db)
      holdSender(sender, pickDelayMs(currentSettings))
      finishCampaignIfEmpty(db, campaign.id)
      return { processed: true }
    } catch (err) {
      const action = classifyWaError(err)
      const metaCode = err instanceof SendwiaError && err.providerCode !== undefined ? ` (Meta ${err.providerCode})` : ''
      const errMsg = `${err instanceof Error ? err.message : String(err)}${metaCode}`
      // A clear refusal: a later attempt is a new request. But once any try got lost (a timeout, a 5xx) the
      // opener may have arrived, so the key stays for good and repeating it cannot reach the lead twice.
      const refused = err instanceof SendwiaError && err.status < 500 && !err.maybeDelivered
      if (refused && item.idempotencyKey === null) {
        db.update(outbox).set({ idempotencyKey: null }).where(eq(outbox.id, item.id)).run()
      }
      // Surely not delivered, so ChatGercep must forget it; after an uncertain try the lead may still answer it.
      const failed = {
        status: 'failed' as const,
        lastError: errMsg,
        ...(refused ? withdrawal(handedOver ? { ...item, handoffState: 'registered' } : item) : {}),
      }

      if (action === 'invalid_recipient') {
        db.update(outbox).set(failed).where(eq(outbox.id, item.id)).run()
        db.update(leads).set({ waStatus: 'invalid' }).where(eq(leads.id, lead.id)).run()
        finishCampaignIfEmpty(db, campaign.id)
      } else if (action === 'opted_out') {
        db.update(outbox).set(failed).where(eq(outbox.id, item.id)).run()
        markOptedOut(db, { id: lead.id, phoneE164: lead.phoneE164 }, 'sendwia_stop', now)
        finishCampaignIfEmpty(db, campaign.id)
      } else if (action === 'pause_all') {
        db.update(outbox).set({ status: 'pending', attempts: item.attempts, lastError: errMsg }).where(eq(outbox.id, item.id)).run()
        updateSettings(db, { globalPause: true, pauseReason: errMsg })
        return { processed: false } // no extra wait: once resumed, this lead is next
      } else if (action === 'outside_window' || action === 'fail') {
        db.update(outbox).set(failed).where(eq(outbox.id, item.id)).run()
        finishCampaignIfEmpty(db, campaign.id)
        const failures = (failuresInARow.get(db) ?? 0) + 1
        failuresInARow.set(db, failures)
        if (failures >= FAILURES_BEFORE_PAUSE) {
          failuresInARow.delete(db)
          updateSettings(db, { globalPause: true, pauseReason: `${failures} pesan pembuka berturut-turut ditolak. Terakhir: ${errMsg}` })
        }
      } else if (attempts >= MAX_SEND_ATTEMPTS) {
        db.update(outbox).set(failed).where(eq(outbox.id, item.id)).run()
        finishCampaignIfEmpty(db, campaign.id)
      } else {
        // action === 'retry': the connection or SendWia is the problem, not this lead
        const wait = err instanceof SendwiaError && err.retryAfter ? err.retryAfter * 1000 : 0
        const backoff = Math.max(wait, RETRY_BACKOFF_MS[Math.min(attempts, RETRY_BACKOFF_MS.length) - 1])
        db.update(outbox)
          .set({ status: 'pending', sendAfter: new Date(now.getTime() + backoff), lastError: errMsg })
          .where(eq(outbox.id, item.id))
          .run()
        holdSender(sender, Math.max(wait, CONNECTION_HOLD_MS))
        return { processed: false }
      }
      holdSender(sender, pickDelayMs(currentSettings))
      return { processed: false }
    }
  }

  return { processed: false }
}
