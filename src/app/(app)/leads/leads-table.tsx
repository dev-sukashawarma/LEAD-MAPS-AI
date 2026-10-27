import type { Lead } from '@/lib/db/schema'
import { KIND_LABELS, waStatusLabel } from '@/lib/leads/labels'
import { DeleteLeadButton } from './delete-lead-button'

const decimal = new Intl.NumberFormat('id-ID', { minimumFractionDigits: 1, maximumFractionDigits: 1 })
const integer = new Intl.NumberFormat('id-ID')

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return url
  }
}

const SOCIAL_SITES: Record<string, string> = {
  'instagram.com': 'Instagram',
  'facebook.com': 'Facebook',
  'tiktok.com': 'TikTok',
  'wa.me': 'WhatsApp',
  'linktr.ee': 'Linktree',
}

/** Short label for a lead's website: the domain, or the platform name for social profiles. */
function websiteLabel(url: string): string {
  const host = hostOf(url)
  const social = Object.entries(SOCIAL_SITES).find(([domain]) => host === domain || host.endsWith(`.${domain}`))
  return social ? social[1] : host
}

export function LeadsTable({ leads }: { leads: Lead[] }) {
  return (
    <div className="space-y-3">
      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead className="text-xs text-slate-500">
            <tr>
              <th className="px-3 py-2.5 font-medium">Bisnis</th>
              <th className="px-3 py-2.5 font-medium">Jenis</th>
              <th className="px-3 py-2.5 font-medium">Kota</th>
              <th className="px-3 py-2.5 font-medium">Rating</th>
              <th className="px-3 py-2.5 font-medium">Telepon</th>
              <th className="px-3 py-2.5 font-medium">Website</th>
              <th className="px-3 py-2.5 font-medium">Email</th>
              <th className="px-3 py-2.5 font-medium">LinkedIn</th>
              <th className="px-3 py-2.5 font-medium">Status WA</th>
              <th className="px-3 py-2.5 font-medium">
                <span className="sr-only">Aksi</span>
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {leads.map((l) => {
              return (
                <tr key={l.id}>
                  <td className="px-3 py-3">
                    <div className="font-medium">{l.name}</div>
                    <div className="text-xs text-slate-500">{l.category ?? '-'}</div>
                  </td>
                  <td className="px-3 py-3">
                    <span
                      className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                        l.kind === 'investor' ? 'bg-amber-100 text-amber-800' : 'bg-slate-100 text-slate-700'
                      }`}
                    >
                      {KIND_LABELS[l.kind]}
                    </span>
                    {l.kind === 'investor' && l.investorCheck && l.investorCheck !== 'investor' && (
                      <span
                        title={l.investorReason ?? undefined}
                        className={`mt-1 block max-w-40 text-[11px] leading-snug ${l.investorCheck === 'not_investor' ? 'text-red-600' : 'text-amber-700'}`}
                      >
                        {l.investorCheck === 'not_investor' ? '⚠ Bukan investor' : '? Belum pasti'}
                        {l.investorReason && <span className="block text-slate-500">{l.investorReason}</span>}
                      </span>
                    )}
                    {l.kind === 'investor' && l.investorCheck === 'investor' && (
                      <span title={l.investorReason ?? undefined} className="mt-1 block text-[11px] text-emerald-700">
                        ✓ Terverifikasi AI
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-3">
                    {l.city ?? '-'}
                    {l.district && <div className="text-xs text-slate-500">Kec. {l.district}</div>}
                  </td>
                  <td className="px-3 py-3 whitespace-nowrap">
                    {l.rating != null ? (
                      <>
                        <span className="text-amber-500">★</span> {decimal.format(l.rating)}
                        <span className="text-xs text-slate-500"> ({integer.format(l.ratingCount ?? 0)})</span>
                      </>
                    ) : l.detailsStatus === 'pending' ? (
                      <span className="text-xs text-slate-400 italic">sedang dicari...</span>
                    ) : (
                      <span className="text-slate-400">-</span>
                    )}
                  </td>
                  <td className="px-3 py-3 whitespace-nowrap">{l.phoneE164 ?? '-'}</td>
                  <td className="px-3 py-3">
                    {l.website ? (
                      <a
                        href={l.website}
                        target="_blank"
                        rel="noreferrer"
                        title={l.website}
                        className="block max-w-44 truncate text-amber-600 hover:underline"
                      >
                        {websiteLabel(l.website)}
                      </a>
                    ) : (
                      <span className="text-slate-400">-</span>
                    )}
                  </td>
                  <td className="px-3 py-3">
                    {l.email ? (
                      <a href={`mailto:${l.email}`} className="text-amber-600 hover:underline">
                        {l.email}
                      </a>
                    ) : l.enrichStatus === 'pending' ? (
                      <span className="text-xs text-slate-400 italic">sedang dicari...</span>
                    ) : (
                      <span className="text-slate-400">-</span>
                    )}
                  </td>
                  <td className="px-3 py-3">
                    {l.linkedin ? (
                      <a href={l.linkedin} target="_blank" rel="noreferrer" className="text-amber-600 hover:underline">
                        Profil
                      </a>
                    ) : (
                      <span className="text-slate-400">-</span>
                    )}
                  </td>
                  <td className="px-3 py-3 whitespace-nowrap">
                    {waStatusLabel(l)}
                  </td>
                  <td className="px-1 py-3 text-right">
                    <DeleteLeadButton id={l.id} name={l.name} />
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </div>
  )
}
