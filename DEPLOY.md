# Deploy ke Coolify

Satu repo, satu resource Coolify per perusahaan. Tiap resource punya volume sendiri
(database + foto yang diunggah), login sendiri, akun SendWia sendiri dan bot Telegram sendiri.

| Resource | Domain | Port di server |
|---|---|---|
| Lead Maps AI | leadmapsai.akbaralatas.com | 3100 |
| Buyer Haraka | buyerharaka.akbaralatas.com | 3101 |

Port 80/443 di server ini dipegang Caddy (bukan proxy Coolify), jadi domain dipasang di Caddy,
dan Coolify cukup membuka aplikasi di `127.0.0.1:<port>`.

## 1. Resource di Coolify (build pack Dockerfile)

1. **+ New → Private Repository (with GitHub App)**, app `dev-sukashawarma`, repo `LEAD-MAPS-AI`,
   branch `main`.
2. **Build strategy: Dockerfile**, base directory `/`, Dockerfile `/Dockerfile`.
   Satu container menjalankan web app dan worker sekaligus (`scripts/start.mjs`).
3. **Domains:** kosongkan.
4. **Networking → Port mappings:** `127.0.0.1:3100:3000` (Buyer Haraka: `127.0.0.1:3101:3000`).
5. **Persistent Storage → + Add → Volume:** destination path `/app/storage`.
   Database dan foto yang diunggah tersimpan di sini; tanpa volume, data hilang tiap redeploy.
6. **Environment Variables:**

| Nama | Isi |
|---|---|
| `APP_URL` | `https://<domain>`, alamat publik; dipakai juga untuk webhook SendWia |
| `APP_USERNAME`, `APP_PASSWORD` | login aplikasi (beda per resource) |
| `AUTH_SECRET` | `openssl rand -hex 32` (beda per resource). Mengunci API key yang disimpan di aplikasi: bila diganti, key harus diisi ulang |
| `GOOGLE_PLACES_API_KEY` | kunci Google Places |
| `AI_BASE_URL` | `https://router-okx.akbaralatas.com/v1` |
| `AI_API_KEY` | kunci 9Router |
| `AI_MODEL` | `SUKA-LEAD-MAPS-AI` |
| `TELEGRAM_BOT_TOKEN` | opsional; bot sendiri per resource, jangan dipakai berdua |
| `SENDWIA_API_KEY` | opsional: API key SendWia untuk akun utama saja. Bila diisi, formulir di aplikasi hilang dan akun lain tidak bisa memakai WhatsApp |
| `CHATGERCEP_KEY`, `CHATGERCEP_URL` | opsional, internal: balasan lead dijawab ChatGercep (URL bawaan: `https://chatgercep.com`) |
| `WA_HISTORY_KEY` | opsional, internal: kunci (`openssl rand -hex 32`) yang dipakai dashboard toko membaca riwayat chat, mencari lead, dan mengirim penawaran dari akun utama. Kunci ini bisa mengirim pesan berbayar, jangan dibagikan. Isi yang sama dipasang di toko sebagai `LEADS_WA_KEY`; kosong = mati |
| `BUSINESS_KEYS` | opsional: nomor dan kunci bisnis lain, `username=nomor,swk_...,cgk_...`, dipisah `;` (lihat "Beberapa bisnis") |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD` | opsional, Email AI: akun email pengirim (port 465 = SSL, 587 = STARTTLS) |
| `IMAP_HOST`, `IMAP_PORT` | opsional, Email AI: membaca balasan (993 = SSL); login sama dengan SMTP kecuali diisi `IMAP_USER`/`IMAP_PASSWORD` |
| `EMAIL_FROM`, `EMAIL_FROM_NAME` | opsional: alamat dan nama pengirim (bawaan: `SMTP_USER`) |

   Tanpa `SENDWIA_API_KEY`, tiap akun menempel key-nya sendiri di aplikasi (lihat langkah 3). Variabel `WA_*` dan `MEDIA_DIR`
   dari versi lama tidak dipakai lagi dan boleh dihapus.

7. **Deploy**. Healthcheck memakai `/api/health`.

## 2. DNS dan Caddy

A record domain ke `31.97.67.66`, lalu tambahkan blok ini di `/etc/caddy/Caddyfile`
(ganti domain dan port) dan `caddy validate --config /etc/caddy/Caddyfile && systemctl reload caddy`:

```
buyerharaka.akbaralatas.com {
	encode gzip
	header {
		X-Robots-Tag "noindex, nofollow"
		Referrer-Policy "strict-origin-when-cross-origin"
		X-Content-Type-Options "nosniff"
		X-Frame-Options "DENY"
		Strict-Transport-Security "max-age=31536000"
		-Server
	}
	reverse_proxy 127.0.0.1:3101
}
```

## 3. Hubungkan WhatsApp dan Telegram

WhatsApp memakai nomor **Official (Meta)** lewat [SendWia](https://app.sendwia.com):

1. Di SendWia: hubungkan nomor perusahaan itu sebagai nomor **Official (Meta)**, atur pembayaran pesannya,
   dan buat template pesan pembuka di menu **Templates** (tunggu sampai disetujui Meta).
2. Di SendWia, menu **Developer → API Keys**: buat key live (`swk_live_...`) dengan pilihan **Semua device akun ini**.
   Key uji (`swk_test_...`) tidak pernah mengirim pesan sungguhan.
3. Login ke aplikasi, buka **WhatsApp AI → Kelola nomor**, lalu tempel key itu. Nomor Official muncul sendiri.
   Tiap akun pengguna di aplikasi mengisi key-nya sendiri.

**Webhook** (pesan masuk dan status kirim) didaftarkan otomatis ke SendWia saat key disimpan, di alamat
`https://<domain>/api/webhook/sendwia/<workspace>` (`main` untuk akun utama). Tidak ada yang perlu diisi di
dashboard SendWia, tapi:

- `APP_URL` harus alamat `https` publik. Kalau kosong, `http`, atau alamat lokal, webhook tidak dipasang dan worker
  mengecek pesan masuk tiap beberapa detik.
- Alamat itu harus tembus lewat Caddy tanpa login tambahan (jangan pasang `basic_auth` atau batasan IP di
  `/api/webhook/sendwia/*`). Setiap kiriman diperiksa tanda tangannya oleh aplikasi. Tes dari luar server:
  `curl -i -X POST https://<domain>/api/webhook/sendwia/main` harus menjawab `401` dari aplikasi
  (`Invalid signature`), bukan `404`, `502` atau halaman login.
- Domain berganti? Ubah `APP_URL` lalu redeploy; webhook lama diganti otomatis.

Telegram: **Pengaturan → Pemantauan Telegram → Hubungkan Telegram**.

## Beberapa bisnis dalam satu aplikasi

Tiap bisnis satu login, dengan lead, arahan AI, batas harian, chat, nomor SendWia dan ChatGercep sendiri. Akun utama
tetap memakai `SENDWIA_API_KEY` dan `CHATGERCEP_KEY`; bisnis lain diatur begini:

1. SendWia: nomor bisnis itu terhubung sebagai **Official (Meta)** mode **Coexistence**, dan template pembukanya sudah
   disetujui Meta. Boleh di akun SendWia yang sama (kunci `swk_` yang sama) atau akun lain.
2. ChatGercep: scan QR nomor yang **sama**, isi Informasi Usaha bisnis itu, nyalakan balasan otomatis, lalu buat kunci
   (`cgk_...`) di halaman nomornya. Izin pengirim akun itu harus aktif.
3. Aplikasi ini: **Pengaturan > Akun**, tambah login, mis. `tokobudi`.
4. Coolify: isi `BUSINESS_KEYS`, lalu redeploy. Contoh dua bisnis:
   `tokobudi=6281234567890,swk_live_xxx,cgk_xxx;tokosari=6289876543210,swk_live_yyy,cgk_yyy`

Nomor yang tertulis di `BUSINESS_KEYS` hanya bisa dipakai login itu, juga bila satu akun SendWia dengan akun utama. Selama
kunci ChatGercep belum tersambung, atau milik nomor lain, pesan pembuka bisnis itu ditahan supaya balasannya tidak
berbayar. Bila sebuah bisnis dihapus dari `BUSINESS_KEYS`, WhatsApp-nya diputus; lead dan chat-nya tetap ada.

## Opsional: balasan lewat scan QR

Pesan pembuka selalu template lewat SendWia. Balasan (AI, manual, foto, notifikasi ke pemilik) bisa dialihkan ke perangkat
tertaut di **nomor yang sama** supaya tidak dihitung Meta: **WhatsApp AI → Kelola nomor → Balasan lewat scan QR**.

- Nomornya harus mode **Coexistence**. Nomor lain yang di-scan ditolak dan dikeluarkan lagi.
- Tidak resmi (Baileys): melanggar ketentuan WhatsApp, dan yang berisiko diblokir adalah nomor Official itu sendiri.
- Pesan masuk tetap dibaca dari SendWia. Kalau perangkatnya terputus, balasan otomatis lewat SendWia lagi (bisa berbayar).
- Login perangkat tersimpan di `wa-link/<id nomor>` di samping database. Isinya akses penuh ke nomor: jangan dibagikan.

## Pindah dari versi scan QR

Versi ini tidak lagi memakai nomor lama yang ditautkan lewat scan QR. Urutannya:

1. **Cadangkan database dulu.** Migrasi `0018` menghapus kolom-kolom login QR dan tidak bisa dibatalkan.
   **Stop** resource di Coolify, lalu di server (`<uuid>` = UUID resource):

   ```bash
   V=$(docker volume ls -q | grep '<uuid>')
   docker run --rm -v "$V":/s:ro -v /root:/b alpine tar -czf "/b/leadmap-sebelum-sendwia-$(date +%Y%m%d).tar.gz" -C /s .
   ```

   Aplikasi desktop: klik kanan ikon tray → Keluar, lalu salin seluruh folder data
   (`%APPDATA%\Bot Pencari Buyer`) sebelum memasang versi baru.
2. **Redeploy.** Migrasi berjalan sendiri saat start. Lead, chat dan pengaturan tetap ada. Pesan pembuka yang masih
   antre dan belum terkirim dihapus dari antrian, dan lead-nya kembali ke daftar lead untuk dikirimi template.
3. **Hubungkan SendWia** seperti langkah 3 di atas. Nomor lama bisa dipakai lagi hanya kalau nomor itu dihubungkan
   sebagai nomor Official di SendWia; chat lamanya lalu ikut tersambung ke nomor itu.
4. Di HP nomor lama: WhatsApp → **Perangkat tertaut**, keluarkan perangkat lama aplikasi ini.
5. Setelah semuanya jalan, folder sesi lama boleh dihapus dengan tangan: `/app/storage/wa-session*` dan
   `/app/storage/workspaces/*/wa-session*` di volume, atau `wa-session*` di folder data aplikasi desktop.

## Memulihkan data lama (Lead Maps AI)

Backup ada di `/root/leadmap-ai-backup-20261020-1628.tar.gz`. Isinya dari versi scan QR; yang dipulihkan cukup
databasenya (migrasi berjalan saat start), lalu hubungkan SendWia seperti langkah 3.
**Stop** resource di Coolify, lalu di server (`<uuid>` = UUID resource di Coolify):

```bash
V=$(docker volume ls -q | grep '<uuid>')
T=$(mktemp -d) && tar -xzf /root/leadmap-ai-backup-20261020-1628.tar.gz -C "$T" data/leadmap.db
docker run --rm -v "$V":/s -v "$T/data":/b alpine sh -c 'cp -a /b/leadmap.db /s/ && chown -R 1000:1000 /s'
rm -rf "$T"
```

Lalu **Start** lagi.

## Alternatif: Docker Compose

`docker-compose.yaml` menjalankan web dan worker sebagai dua service dengan host network
(`WEB_PORT` menentukan port, 9Router lewat `127.0.0.1:20129`). Pakai ini hanya bila build pack
Docker Compose di Coolify berjalan baik untukmu.

## Catatan

- Jalankan satu worker saja per database (satu container per resource): dua worker bisa mengirim antrian yang
  sama dua kali dan saling memutus perangkat tertaut.
- Update: push ke `main`, lalu **Redeploy**. Migrasi database berjalan otomatis saat start.

## Aplikasi desktop Windows (installer .exe, ±30 MB)

Tanpa Electron, supaya installer kecil. Isi aplikasi terpasang (`%LOCALAPPDATA%\Programs\Bot Pencari Buyer`):

- `BotPencariBuyer.exe`: peluncur kecil dari `desktop/launcher/Launcher.cs`, dikompilasi dengan C# compiler
  bawaan Windows. Mengurus layar **Buat Login** (pembukaan pertama), ikon tray (Buka, folder data/log,
  Cek update, Atur ulang login, Keluar), mencegah Windows sleep, dan update otomatis.
- `bpb-node.exe`: runtime Node.js yang menjalankan server dan worker.
- `server/`: build Next.js *standalone* (hanya file yang dipakai server) + worker & migrasi yang dibundel esbuild.

Jendela aplikasi = Microsoft Edge mode aplikasi (bawaan Windows 10/11), bahasa Indonesia, profil sendiri.
Peluncur membuka dashboard lewat `/api/auth/desktop` dengan token sekali pakai (ditandatangani `AUTH_SECRET`),
jadi pemilik tidak perlu mengetik password di PC sendiri. Menutup jendela **tidak** menghentikan bot (tetap di
tray); klik kanan ikon tray → Keluar untuk berhenti.

- **Login**: `%APPDATA%\Bot Pencari Buyer\login.json` (password dienkripsi Windows DPAPI, `AUTH_SECRET` acak).
- **Data** (database, foto yang diunggah, log, profil Edge): `%APPDATA%\Bot Pencari Buyer\`, tidak
  terhapus saat uninstall/update.
- **Kunci API** Google Places dan token AI diisi pelanggan di Pengaturan → Kunci API; API key SendWia di
  WhatsApp AI → Kelola nomor. Tanpa alamat publik, pesan masuk WhatsApp dicek tiap beberapa detik.
- Migrasi Drizzle dijalankan setiap aplikasi dibuka.

### Build installer (di Windows)

```powershell
npm ci
npm run desktop:build      # next build standalone + bundel + peluncur C# + NSIS
```

Hasil: `desktop/dist/BotPencariBuyer-Setup-<versi>.exe` dan `desktop/dist/latest.json`. Butuh NSIS: dipakai
`makensis.exe` dari cache electron-builder bila ada, NSIS terpasang, atau env `MAKENSIS`. Node yang menjalankan
build ikut dikemas sebagai `bpb-node.exe` (pakai Node 22/24 x64). `--skip-next` memakai `.next` yang sudah ada.
Bila `next build` berhenti sekali dengan "SecurityFatalError" (saran upgrade Next.js), skrip mengulang otomatis.

### Update otomatis untuk pelanggan

Peluncur mengecek `latest.json` dari rilis terbaru repo publik `dev-sukashawarma/bot-pencari-buyer-releases`
30 detik setelah dibuka lalu tiap 4 jam (juga tray → Cek update), mengunduh installer baru, mencocokkan SHA-256,
lalu bertanya "Pasang sekarang?". Installer berjalan diam-diam (`/S /UPDATE`) dan membuka versi baru; data tetap.

```powershell
npm version patch --no-git-tag-version   # versi wajib naik
npm run desktop:release                  # build + gh release create v<versi> (installer + latest.json)
```

Catatan: installer belum ditandatangani (SmartScreen akan memperingatkan). Uji tanpa menyentuh data asli:
set `BPB_DATA_DIR=<folder>` sebelum menjalankan `BotPencariBuyer.exe`.

## Checkout & pembayaran (bot24jam.com/checkout)

Pembeli mengisi data → pilih metode → dapat nomor VA / kode QRIS di `/checkout/bayar/<kode>`;
halaman itu cek status tiap 5 detik dan berubah jadi "Pembayaran berhasil" begitu lunas.
BCA Virtual Account lewat **iPaymu**; QRIS, BNI, BRI, Mandiri Bill, Permata, CIMB lewat **Midtrans** (Core API).
Pesanan tersimpan di tabel `orders` (database workspace utama). Bila `TELEGRAM_BOT_TOKEN` diisi dan chat
Telegram sudah dipasangkan, pemilik dapat notifikasi "💰 Pembayaran masuk".

Env di Coolify:

| Env | Isi |
|---|---|
| `IPAYMU_VA` | Nomor VA merchant iPaymu (menu Integrasi) |
| `IPAYMU_API_KEY` | API Key iPaymu (pasangan VA di atas, environment yang sama) |
| `IPAYMU_PRODUCTION` | `true` untuk akun live, `false` untuk sandbox |
| `MIDTRANS_SERVER_KEY` | Server Key Midtrans (Settings → Access Keys) |
| `MIDTRANS_PRODUCTION` | `true` untuk production, `false` untuk sandbox |
| `CHECKOUT_BASE_URL` | `https://bot24jam.com` (dipakai untuk URL webhook) |
| `PRODUCT_DOWNLOAD_URL` | Opsional: link unduhan installer di halaman sukses |

Webhook (dikirim otomatis per transaksi, tidak wajib diisi di dashboard):
`https://bot24jam.com/api/payments/midtrans` dan `https://bot24jam.com/api/payments/ipaymu`.
Status pesanan selalu dibaca ulang dari API gateway, jadi notifikasi palsu tidak bisa menandai lunas.

Sebelum live: aktifkan QRIS, VA (BNI/BRI/Permata/CIMB) dan Mandiri Bill di akun Midtrans; iPaymu production
mensyaratkan domain & IP server didaftarkan (IP & Domain Validation di dashboard iPaymu).
