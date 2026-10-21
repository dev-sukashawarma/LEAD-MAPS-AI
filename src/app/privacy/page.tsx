import type { Metadata } from 'next'
import Link from 'next/link'

export const metadata: Metadata = { title: 'Kebijakan Privasi · LeadMap-AI' }

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-2">
      <h2 className="text-lg font-semibold text-slate-800">{title}</h2>
      <div className="space-y-2 text-sm leading-relaxed text-slate-600">{children}</div>
    </section>
  )
}

/** Public privacy policy, required by Google for "Login dengan Google" on Email AI. */
export default function PrivacyPage() {
  return (
    <main className="mx-auto max-w-3xl space-y-8 px-5 py-12">
      <header className="space-y-2">
        <p className="text-sm font-semibold text-amber-600">LeadMap-AI</p>
        <h1 className="text-3xl font-bold text-slate-900">Kebijakan Privasi</h1>
        <p className="text-sm text-slate-500">Berlaku sejak 21 Oktober 2026.</p>
      </header>

      <Section title="Tentang aplikasi ini">
        <p>
          LeadMap-AI adalah aplikasi internal untuk mencari calon pelanggan usaha dari data publik Google Maps, lalu menghubungi mereka lewat
          WhatsApp dan email dengan bantuan AI. Aplikasi ini hanya dipakai oleh pemiliknya dan tidak terbuka untuk pendaftaran umum.
        </p>
      </Section>

      <Section title="Data yang kami simpan">
        <ul className="list-disc space-y-1 pl-5">
          <li>Data usaha dari Google Maps: nama, alamat, kategori, nomor telepon, website dan rating.</li>
          <li>Email dan profil LinkedIn yang tercantum di website publik usaha tersebut.</li>
          <li>Isi percakapan WhatsApp dan email antara pemilik aplikasi dan calon pelanggan.</li>
          <li>Akun email yang dihubungkan pemilik aplikasi, termasuk token akses Google, disimpan terenkripsi.</li>
        </ul>
      </Section>

      <Section title="Penggunaan data Google (Gmail)">
        <p>
          Saat pemilik aplikasi memilih <b>Login dengan Google</b>, aplikasi meminta izin Gmail untuk dua hal saja: mengirim email penawaran
          dari akun tersebut dan membaca balasan dari calon pelanggan yang sudah dihubungi, supaya AI bisa membalasnya. Email lain di kotak
          masuk tidak disimpan dan tidak diproses AI.
        </p>
        <p>
          Penggunaan dan pemindahan informasi yang diterima dari Google API mengikuti{' '}
          <a
            href="https://developers.google.com/terms/api-services-user-data-policy"
            className="font-medium text-amber-700 underline"
            target="_blank"
            rel="noreferrer"
          >
            Google API Services User Data Policy
          </a>
          , termasuk ketentuan Limited Use. Data Gmail tidak dijual, tidak dipakai untuk iklan, dan tidak dipakai untuk melatih model AI umum.
        </p>
      </Section>

      <Section title="Berbagi data">
        <p>
          Data tidak dijual atau dibagikan ke pihak lain. Teks percakapan dikirim ke layanan AI yang dipakai aplikasi hanya untuk menulis
          balasan, lalu disimpan di server aplikasi sendiri.
        </p>
      </Section>

      <Section title="Penyimpanan dan penghapusan">
        <p>
          Data disimpan di server pemilik aplikasi. Akses Gmail bisa dicabut kapan saja lewat tombol Putuskan di aplikasi atau di{' '}
          <a href="https://myaccount.google.com/permissions" className="font-medium text-amber-700 underline" target="_blank" rel="noreferrer">
            pengaturan akun Google
          </a>
          ; token akses lalu dihapus. Calon pelanggan yang meminta berhenti tidak akan dihubungi lagi, dan percakapan bisa dihapus dari
          aplikasi.
        </p>
      </Section>

      <Section title="Kontak">
        <p>Untuk pertanyaan tentang privasi, hubungi pemilik aplikasi melalui email dukungan yang tercantum di layar izin Google.</p>
      </Section>

      <footer className="border-t border-slate-200 pt-6 text-sm">
        <Link href="/login" className="font-medium text-amber-700 hover:underline">
          ← Kembali ke LeadMap-AI
        </Link>
      </footer>
    </main>
  )
}
