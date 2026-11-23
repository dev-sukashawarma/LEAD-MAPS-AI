# Deploy ke Coolify

Satu repo, satu resource Coolify per perusahaan. Tiap resource punya volume sendiri
(database + sesi WhatsApp), login sendiri, nomor WA sendiri dan bot Telegram sendiri.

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
   Database dan sesi WhatsApp tersimpan di sini; tanpa volume, data hilang tiap redeploy.
6. **Environment Variables:**

| Nama | Isi |
|---|---|
| `APP_URL` | `https://<domain>` |
| `APP_USERNAME`, `APP_PASSWORD` | login aplikasi (beda per resource) |
| `AUTH_SECRET` | `openssl rand -hex 32` (beda per resource) |
| `GOOGLE_PLACES_API_KEY` | kunci Google Places |
| `AI_BASE_URL` | `https://router-okx.akbaralatas.com/v1` |
| `AI_API_KEY` | kunci 9Router |
| `AI_MODEL` | `SUKA-LEAD-MAPS-AI` |
| `TELEGRAM_BOT_TOKEN` | opsional; bot sendiri per resource, jangan dipakai berdua |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD` | opsional, Email AI: akun email pengirim (port 465 = SSL, 587 = STARTTLS) |
| `IMAP_HOST`, `IMAP_PORT` | opsional, Email AI: membaca balasan (993 = SSL); login sama dengan SMTP kecuali diisi `IMAP_USER`/`IMAP_PASSWORD` |
| `EMAIL_FROM`, `EMAIL_FROM_NAME` | opsional: alamat dan nama pengirim (bawaan: `SMTP_USER`) |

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

Login, lalu **Inbox → Hubungkan WhatsApp** (scan QR dengan nomor perusahaan itu) dan
**Pengaturan → Pemantauan Telegram → Hubungkan Telegram**.

## Memulihkan data lama (Lead Maps AI)

Backup ada di `/root/leadmap-ai-backup-20261020-1628.tar.gz` (database + sesi WA).
**Stop** resource di Coolify, lalu di server (`<uuid>` = UUID resource di Coolify):

```bash
V=$(docker volume ls -q | grep '<uuid>')
T=$(mktemp -d) && tar -xzf /root/leadmap-ai-backup-20261020-1628.tar.gz -C "$T" data/leadmap.db data/wa-session
docker run --rm -v "$V":/s -v "$T/data":/b alpine sh -c 'cp -a /b/leadmap.db /b/wa-session /s/ && chown -R 1000:1000 /s'
rm -rf "$T"
```

Lalu **Start** lagi.

## Alternatif: Docker Compose

`docker-compose.yaml` menjalankan web dan worker sebagai dua service dengan host network
(`WEB_PORT` menentukan port, 9Router lewat `127.0.0.1:20129`). Pakai ini hanya bila build pack
Docker Compose di Coolify berjalan baik untukmu.

## Catatan

- Satu container per resource saja: worker memegang sesi WhatsApp, dua worker pada sesi yang sama
  akan saling memutus.
- Update: push ke `main`, lalu **Redeploy**. Migrasi database berjalan otomatis saat start.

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
