import { and, asc, count, eq, gte, inArray, isNull, lte, or } from 'drizzle-orm'
import { buildTemplateParams, finishCampaignIfEmpty } from '@/lib/campaigns/repo'
import { addMessage, getOrCreateConversation } from '@/lib/conversations/repo'
import type { Db } from '@/lib/db/client'
import { campaigns, conversations, leads, outbox, type OutboxItem } from '@/lib/db/schema'
import { getSettings, updateSettings } from '@/lib/settings/repo'
import type { AiResponder } from '@/lib/ai/responder'
import { AI_OPENER_TEMPLATE } from '@/lib/outreach/start'
import { connectedAccounts, updateWaAccount } from '@/lib/wa-accounts/repo'
import type { WhatsAppClient } from '@/lib/whatsapp/client'
import { classifyWaError, MAX_SEND_ATTEMPTS, RETRY_BACKOFF_MS } from '@/lib/whatsapp/errors'
import { isWithinWorkingHours, nextWorkingStart, pickDelayMs } from './schedule'

const DAY_MS = 24 * 60 * 60_000

export async function processOutbox(
  db: Db,
  wa: WhatsAppClient,
  now: Date = new Date(),
  ai?: AiResponder,
): Promise<{ processed: boolean }> {
  const currentSettings = getSettings(db)
  if (currentSettings.globalPause || currentSettings.aiStopped) return { processed: false }

  // Each linked number has its own pace and daily cap; without one (Cloud API) the global ones apply.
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
        eq(outbox.status, 'pending'),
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

    if (!lead.phoneE164) {
      db.update(outbox).set({ status: 'failed', lastError: 'No phone number' }).where(eq(outbox.id, item.id)).run()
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

    // Lock item
    const attempts = item.attempts + 1
    db.update(outbox).set({ status: 'sending', attempts }).where(eq(outbox.id, item.id)).run()

    try {
      let messageId: string
      let body: string
      let author: 'ai' | 'template'
      if (campaign.templateName === AI_OPENER_TEMPLATE) {
        // Linked WhatsApp: the AI writes a personal first message, sent as plain text.
        if (!ai?.writeOpener) throw new Error('AI is not configured for opening messages')
        body = await ai.writeOpener({
          leadName: lead.name,
          category: lead.category,
          city: lead.city,
          country: lead.country,
          kind: lead.kind,
          productInfo: currentSettings.productInfo,
          instructions: campaign.instructions?.trim() ? campaign.instructions : currentSettings.aiInstructions,
        })
        ;({ messageId } = await wa.sendText(lead.phoneE164, body, sender))
        author = 'ai'
      } else {
        const params = buildTemplateParams(campaign.variableMap, lead)
        ;({ messageId } = await wa.sendTemplate(lead.phoneE164, {
          name: campaign.templateName,
          lang: campaign.templateLang,
          params,
        }))
        body = `[Template: ${campaign.templateName}] ${params.join(' | ')}`
        author = 'template'
      }

      // Success
      db.update(outbox)
        .set({ status: 'sent', waMessageId: messageId, sentAt: now, waAccountId: sender })
        .where(eq(outbox.id, item.id))
        .run()

      db.update(leads).set({ waStatus: 'contacted' }).where(eq(leads.id, lead.id)).run()

      const conv = getOrCreateConversation(db, lead.id, now)
      // The chat stays on the number that opened it.
      if (sender !== null) {
        const phone = connected.find((a) => a.id === sender)?.phone ?? null
        db.update(conversations).set({ waAccountId: sender, waFromPhone: phone }).where(eq(conversations.id, conv.id)).run()
      }
      addMessage(db, {
        conversationId: conv.id,
        direction: 'out',
        author,
        body,
        waMessageId: messageId,
        status: 'sent',
      }, now)

      // Send promo / product photos attached to this campaign
      if (campaign.images && campaign.images.length > 0 && wa.sendImage) {
        for (const imgUrl of campaign.images) {
          try {
            await new Promise((r) => setTimeout(r, 600))
            const imgRes = await wa.sendImage(lead.phoneE164, imgUrl, undefined, sender)
            addMessage(
              db,
              {
                conversationId: conv.id,
                direction: 'out',
                author,
                body: '[Foto]',
                mediaUrl: imgUrl,
                waMessageId: imgRes.messageId,
                status: 'sent',
              },
              new Date(),
            )
          } catch (imgErr) {
            console.error(`Gagal mengirim foto promo ${imgUrl} ke ${lead.phoneE164}:`, imgErr)
          }
        }
      }

      const nextAllowedAt = now.getTime() + pickDelayMs(currentSettings)
      if (sender === null) updateSettings(db, { nextAllowedAt })
      else updateWaAccount(db, sender, { nextAllowedAt: new Date(nextAllowedAt) })
      finishCampaignIfEmpty(db, campaign.id)
      return { processed: true }
    } catch (err) {
      const action = classifyWaError(err)
      const errMsg = err instanceof Error ? err.message : String(err)

      if (action === 'invalid_recipient') {
        db.update(outbox).set({ status: 'failed', lastError: errMsg }).where(eq(outbox.id, item.id)).run()
        db.update(leads).set({ waStatus: 'invalid' }).where(eq(leads.id, lead.id)).run()
        finishCampaignIfEmpty(db, campaign.id)
      } else if (action === 'pause_all') {
        db.update(outbox).set({ status: 'pending', lastError: errMsg }).where(eq(outbox.id, item.id)).run()
        updateSettings(db, { globalPause: true, pauseReason: errMsg })
      } else if (action === 'outside_window' || action === 'fail') {
        db.update(outbox).set({ status: 'failed', lastError: errMsg }).where(eq(outbox.id, item.id)).run()
        finishCampaignIfEmpty(db, campaign.id)
      } else {
        // action === 'retry'
        if (attempts >= MAX_SEND_ATTEMPTS) {
          db.update(outbox).set({ status: 'failed', lastError: errMsg }).where(eq(outbox.id, item.id)).run()
          finishCampaignIfEmpty(db, campaign.id)
        } else {
          const backoff = RETRY_BACKOFF_MS[attempts - 1] ?? 1_800_000
          const sendAfter = new Date(now.getTime() + backoff)
          db.update(outbox)
            .set({ status: 'pending', sendAfter, lastError: errMsg })
            .where(eq(outbox.id, item.id))
            .run()
        }
      }
      return { processed: false }
    }
  }

  return { processed: false }
}