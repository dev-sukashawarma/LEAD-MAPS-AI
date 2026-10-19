import { getDb } from '@/lib/db/client'
import { listLeads } from '@/lib/leads/repo'

export const dynamic = 'force-dynamic'

const WA_LABELS: Record<string, string> = {
  new: 'Baru',
  queued: 'Antri',
  contacted: 'Sudah dihubungi',
  invalid: 'Bukan WA',
  skipped_landline: 'Telepon kantor',
  no_phone: 'Tanpa nomor',
}

export default function LeadsPage() {
  const leads = listLeads(getDb())
  return (
    <div className="rounded-2xl bg-[#fffdf7] p-6">
      <h1 className="mb-4 text-lg font-semibold">Lead tersimpan ({leads.length})</h1>
      {leads.length === 0 ? (
        <p className="text-sm text-slate-500">Belum ada lead. Simpan dari halaman Cari Lead.</p>
      ) : (
        <table className="w-full rounded-xl bg-white text-left text-sm">
          <thead className="text-slate-500">
            <tr>
              <th className="px-4 py-2">Bisnis</th>
              <th className="px-2 py-2">Kategori</th>
              <th className="px-2 py-2">Kota</th>
              <th className="px-2 py-2">Telepon</th>
              <th className="px-2 py-2">Status WA</th>
            </tr>
          </thead>
          <tbody>
            {leads.map((l) => (
              <tr key={l.id} className="border-t border-slate-100">
                <td className="px-4 py-3 font-medium">{l.name}</td>
                <td className="px-2 py-3">{l.category ?? '-'}</td>
                <td className="px-2 py-3">{l.city ?? '-'}</td>
                <td className="px-2 py-3">{l.phoneE164 ?? '-'}</td>
                <td className="px-2 py-3">{WA_LABELS[l.waStatus] ?? l.waStatus}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  )
}