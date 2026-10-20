# Deploy ke Coolify

Satu repo, satu salinan Coolify per perusahaan. Tiap salinan punya volume sendiri
(database + sesi WhatsApp), login sendiri, nomor WA sendiri dan bot Telegram sendiri.

| Salinan | Domain | `WEB_PORT` |
|---|---|---|
| LeadMap AI | leadmapsai.akbaralatas.com | 3100 |
| Buyer Haraka | buyerharaka.akbaralatas.com | 3101 |

## 1. Buat resource di Coolify

1. **+ New → Private Repository (GitHub App)** atau **Deploy Key**, pilih repo ini, branch `main`.
2. **Build Pack: Docker Compose**, file `docker-compose.yaml`.
3. Kosongkan kolom *Domains* untuk service `web`: aplikasi memakai host network dan dibuka lewat
   Caddy server (langkah 3), sama seperti aplikasi lain di VPS ini.
4. Isi **Environment Variables**:

| Nama | Isi |
|---|---|
| `WEB_PORT` | 3100 / 3101 (lihat tabel di atas, harus beda per salinan) |
| `APP_URL` | `https://<domain>` |
| `APP_USERNAME`, `APP_PASSWORD` | login aplikasi |
| `AUTH_SECRET` | string acak panjang, mis. hasil `openssl rand -hex 32` |
| `GOOGLE_PLACES_API_KEY` | kunci Google Places |
| `AI_API_KEY` | kunci 9Router |
| `AI_BASE_URL` | opsional, bawaan `http://127.0.0.1:20129/v1` |
| `AI_MODEL` | opsional, bawaan `SUKA-LEAD-MAPS-AI` |
| `TELEGRAM_BOT_TOKEN` | opsional, token bot Telegram (beda per salinan) |

5. **Deploy**. Tunggu `web` berstatus *healthy*.

## 2. DNS

Buat A record domain ke IP VPS `31.97.67.66`.

## 3. Caddy di server

Tambahkan blok ini di `/etc/caddy/Caddyfile` (ganti domain dan port), lalu
`caddy validate --config /etc/caddy/Caddyfile && systemctl reload caddy`:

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

## 4. Hubungkan WhatsApp dan Telegram

Login ke aplikasi, lalu **Inbox → Hubungkan WhatsApp** (scan QR dengan nomor perusahaan itu) dan
**Pengaturan → Pemantauan Telegram → Hubungkan Telegram**.

## Memulihkan data lama (hanya LeadMap AI)

Backup lama ada di `/root/leadmap-ai-backup-20261020-1628.tar.gz` (database + sesi WA).
Setelah deploy pertama, **Stop** resource di Coolify, lalu di server:

```bash
V=$(docker volume ls -q | grep '<uuid-resource>.*storage')
T=$(mktemp -d) && tar -xzf /root/leadmap-ai-backup-20261020-1628.tar.gz -C "$T" data/leadmap.db data/wa-session
docker run --rm -v "$V":/s -v "$T/data":/b alpine sh -c 'cp -a /b/leadmap.db /b/wa-session /s/ && chown -R 1000:1000 /s'
rm -rf "$T"
```

Lalu **Start** lagi. Isi `.env.local` lama juga ada di backup itu bila perlu menyalin nilainya ke Coolify.

## Catatan

- Jalankan **satu** salinan tiap service. Worker memegang sesi WhatsApp; dua worker pada sesi yang
  sama akan saling memutus.
- Update: push ke `main` lalu **Redeploy** tiap resource. Migrasi database berjalan otomatis saat start.
