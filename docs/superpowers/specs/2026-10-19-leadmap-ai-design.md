# LeadMap-AI — Design Spec

Tanggal: 2026-10-19
Status: Menunggu review user

> **Catatan 2026-12-25:** WhatsApp sekarang lewat SendWia REST API v2 (nomor Official Meta), bukan langsung ke Meta Cloud API. API key diisi di WhatsApp AI → Kelola nomor, variabel `WA_*` tidak dipakai lagi. Lihat `src/lib/sendwia/` dan `DEPLOY.md`.

## 1. Tujuan

Web app untuk dipakai sendiri (single user) yang:

1. **Lead Finder** — mencari bisnis dari Google Maps berdasarkan kata kunci + negara (+ kota opsional), menampilkan daftar (nama, alamat, kategori, kota, telepon), lalu user memilih lead yang disimpan.
2. **Outreach Bot** — mengirim pesan pertama otomatis via **WhatsApp Cloud API resmi** (template yang sudah disetujui Meta) ke lead tersimpan, lalu **AI (via 9Router) membalas otomatis** ketika lead merespons.

Kriteria sukses:
- Input `charcoal` + `United States` + "Semua kota" + maks 500 → menghasilkan hingga 500 lead unik dengan nomor telepon, tanpa user mengatur radius.
- Lead terpilih bisa dikirimi template WA secara otomatis dengan batas harian, jeda, dan jam kerja lokal.
- Balasan lead dijawab AI dalam jendela 24 jam; permintaan berhenti ("STOP") dihormati permanen.

## 2. Di luar cakupan v1 (YAGNI)

Multi-user/login, ekspor ke CRM, scraping email, follow-up otomatis berulang, dashboard analitik, grid-search seluruh wilayah.

## 3. Stack

- **Next.js** (App Router, TypeScript) — UI + API routes + webhook.
- **Tailwind CSS v4** — UI dengan komponen sederhana buatan sendiri (gaya mengikuti screenshot: kartu krem, aksen oranye).
- **SQLite** via **Drizzle ORM** + `better-sqlite3`, mode WAL (dipakai bersama oleh web dan worker).
- **Worker** — proses Node terpisah (`tsx scripts/worker.ts`) untuk job pencarian dan antrian kirim.
- **Google Places API (New)** — Text Search.
- **WhatsApp Cloud API** (Meta Graph API).
- **9Router** (gateway AI self-hosted, MIT, `npm install -g 9router`) sebagai backend AI, diakses lewat endpoint OpenAI-compatible (`POST {AI_BASE_URL}/chat/completions`) memakai paket npm `openai`. Model dipilih via env `AI_MODEL` dengan format 9Router `provider/model` (mis. `cc/claude-opus-4-6`) atau nama combo (fallback antar model diatur di dashboard 9Router).
- Library: `openai` (client untuk 9Router), `libphonenumber-js` (normalisasi nomor), `tz-lookup` (zona waktu dari koordinat), `zod` (validasi), Vitest (test).
- Dijalankan lokal dengan **Cloudflare Tunnel** untuk URL webhook publik, atau di 1 VPS.

### Environment variables

```
GOOGLE_PLACES_API_KEY=
AI_BASE_URL=http://localhost:20128/v1   # endpoint 9Router
AI_API_KEY=                              # API key dari dashboard 9Router (boleh kosong bila REQUIRE_API_KEY=false)
AI_MODEL=                                # mis. cc/claude-opus-4-6 atau nama combo 9Router
WA_PHONE_NUMBER_ID=
WA_ACCESS_TOKEN=
WA_APP_SECRET=
WA_VERIFY_TOKEN=
WA_GRAPH_VERSION=v23.0      # dapat diubah
DATABASE_PATH=./data/leadmap.db
```

## 4. Arsitektur

```
┌──────────── Next.js (web) ─────────────┐        ┌──── worker (proses Node) ─────┐
│ /search     form + tabel hasil         │        │ loop tiap 5 dtk:              │
│ /leads      lead tersimpan + status    │        │  - job pencarian (sweep)      │
│ /campaigns  pilih template, mulai/jeda │ SQLite │  - antrian outbox (kirim WA)  │
│ /inbox      percakapan, ambil alih     │◄──────►│ cek batas harian & jam kirim  │
│ /settings   info produk utk AI, batas  │        │ tandai sent / failed / retry  │
│ /api/webhook/whatsapp ◄── Meta (pesan masuk, status terkirim/dibaca)
└────────────────────────────────────────┘
```

Pencarian dijalankan oleh worker (bukan di request HTTP) supaya sapuan 30+ request tidak timeout dan bisa dilanjutkan bila terputus. UI mem-polling progres.

### Struktur folder

```
src/
  app/                      # halaman & API routes Next.js
    search/ leads/ campaigns/ inbox/ settings/
    api/searches/  api/leads/  api/campaigns/  api/conversations/
    api/webhook/whatsapp/route.ts
  lib/
    db/        schema.ts, client.ts
    places/    client.ts (Text Search), sweep.ts (sapu kota), cities.ts
    phone/     normalize.ts
    whatsapp/  client.ts, webhook.ts (verifikasi + parsing), errors.ts
    ai/        responder.ts (balasan + klasifikasi), optout.ts
    queue/     outbox.ts, schedule.ts (batas harian, jam kerja, jeda)
scripts/
  worker.ts
  build-cities.ts           # GeoNames cities15000 -> data/cities/<ISO2>.json
data/cities/*.json          # top 200 kota per negara (nama, lat, lng, populasi)
tests/
```

Setiap modul di `lib/` tidak bergantung pada Next.js dan dapat dites terpisah; client eksternal (Places, WA, AI) dapat di-inject/mock.

## 5. Lead Finder

### 5.1 Form (`/search`)

| Field | Perilaku |
|---|---|
| Kata kunci | wajib, teks bebas |
| Negara | dropdown semua negara (ISO 3166-1 alpha-2) |
| Kota | default **"Semua kota"**; dropdown kota dari `data/cities/<negara>.json` |
| Radius | default **"Otomatis"**; opsi manual 5/10/25/50 km (hanya aktif jika kota dipilih) |
| Maksimal hasil | 20 / 60 / 100 / 250 / 500 |

Tombol **Cari lead** → `POST /api/searches` → membuat baris `searches` status `queued` → UI polling `GET /api/searches/:id` (progres: kota ke-n dari m, jumlah hasil).

### 5.2 Algoritma sweep (`lib/places/sweep.ts`)

```
sweepSearch({ keyword, country, city?, radius?, max }):
  targets = city ? [city] : topCitiesByPopulation(country)   # urut populasi turun
  seen = Set<place_id>
  for target in targets (mulai dari searches.cursor bila melanjutkan):
    radius = radius ?? autoRadius(target.population)
    for page in 1..3 (pageToken):                            # max 60 hasil per query
      res = textSearch({ textQuery: `${keyword} in ${target.name}`,
                         locationBias: circle(target.lat, target.lng, radius),
                         regionCode: country, languageCode: "id", pageSize: 20 })
      for p in res.places: if p.id not in seen → simpan ke search_results, seen.add
      if seen.size >= max → selesai
      if !res.nextPageToken → break
    simpan cursor = index target berikutnya
```

- `autoRadius(pop)`: < 100rb → 10 km; < 1jt → 25 km; ≥ 1jt → 50 km (batas maksimal `locationBias` Places = 50 km).
- Query "Semua kota" berhenti ketika `max` tercapai atau daftar kota habis.
- Hanya place dengan `businessStatus = OPERATIONAL` yang disimpan; place tanpa telepon tetap disimpan tetapi ditandai `no_phone` (tidak bisa dikirimi pesan).

### 5.3 Text Search request

`POST https://places.googleapis.com/v1/places:searchText`
Header: `X-Goog-Api-Key`, `X-Goog-FieldMask: places.id,places.displayName,places.formattedAddress,places.addressComponents,places.location,places.primaryTypeDisplayName,places.nationalPhoneNumber,places.internationalPhoneNumber,places.websiteUri,places.businessStatus,nextPageToken`

- Kota diambil dari `addressComponents` bertipe `locality` (fallback: nama kota target sweep), supaya kolom Kota tidak kosong "-".
- Kategori = `primaryTypeDisplayName` (bahasa Indonesia via `languageCode=id`, mis. "Pemasok batu bara").
- Perkiraan biaya: field telepon termasuk SKU Text Search Enterprise; 500 hasil ≈ 25–40 request ≈ $1–2 (di luar kuota gratis bulanan).

### 5.4 Tabel hasil

Sesuai screenshot: header "N hasil ditemukan. Pilih lead yang ingin disimpan.", kolom checkbox | Bisnis (nama + alamat) | Kategori | Kota | Telepon; checkbox header untuk pilih semua; tombol **Simpan lead terpilih** → `POST /api/leads` (upsert berdasarkan `place_id`).

### 5.5 Normalisasi nomor (`lib/phone/normalize.ts`)

- Dari `internationalPhoneNumber` (fallback `nationalPhoneNumber` + negara) → E.164 dengan `libphonenumber-js/max`.
- `getType()`: `FIXED_LINE` pasti → `wa_status = skipped_landline`; `MOBILE` / `FIXED_LINE_OR_MOBILE` (mis. US) → boleh dikirimi. Nomor yang ternyata tidak punya WA ditangani lewat error kirim (§6.4).

## 6. Outreach Bot

### 6.1 Kampanye (`/campaigns`)

- User memilih **template WA yang sudah disetujui** (nama template + bahasa diisi manual di v1) dan memetakan variabel: `{{1}}` → nama bisnis, `{{2}}` → kota (pilihan: nama_bisnis, kota, kategori, teks tetap).
- User memilih lead (filter: dari pencarian tertentu, `wa_status = new`) → **Mulai** → baris `outbox` dibuat untuk tiap lead yang lolos pengecekan: punya nomor valid, tidak ada di `opt_outs`, belum pernah dikirimi template pada kampanye mana pun.
- Tombol **Jeda / Lanjutkan** per kampanye.

### 6.2 Aturan pengiriman (`lib/queue/schedule.ts`)

Default (dapat diubah di `/settings`):
- **Batas harian: 50** pesan pertama per hari (semua kampanye digabung). Batas Meta untuk nomor baru = 250 kontak/hari; dibuat di bawahnya untuk menjaga quality rating.
- **Jeda acak 30–90 detik** antar kirim.
- **Jam kirim 09:00–17:00 zona waktu lead** (dari `lat/lng` via `tz-lookup`); di luar jam itu job ditunda ke jam 09:00 berikutnya.
- Satu template pertama per nomor, sekali saja.

### 6.3 Worker (`scripts/worker.ts`)

Loop tiap 5 detik:
1. Ambil 1 job `searches` berstatus `queued`/`running` → jalankan `sweepSearch` (resumable dari `cursor`).
2. Proses semua `jobs` bertipe `ai_reply` yang `pending` (§6.6) — prioritas di atas outbox karena jendela 24 jam dan lead sedang aktif.
3. Ambil `outbox` paling awal dengan `status = pending`, `send_after <= now`, kampanye tidak dijeda, batas harian belum habis, dan jeda dari kiriman terakhir sudah lewat → kirim template → `sent` + simpan `wa_message_id`.

Satu proses worker saja (tidak ada concurrency) — cukup untuk 50–250 pesan/hari.

### 6.4 Error WhatsApp (`lib/whatsapp/errors.ts`)

| Kondisi | Tindakan |
|---|---|
| 5xx / network / `130429` (throughput) | retry, backoff 1m → 5m → 30m, maks 3 kali, lalu `failed` |
| `131026` (tidak dapat dikirim / bukan pengguna WA) | `failed`, lead `wa_status = invalid`, tanpa retry |
| `131048` (spam rate limit), `131056` (pair rate limit), quality rating turun | **jeda otomatis semua kampanye** + banner peringatan di UI |
| `131047` (di luar jendela 24 jam) | balasan AI tidak dikirim, percakapan ditandai `needs_human` |
| token invalid (`190`) | jeda semua, banner "periksa WA_ACCESS_TOKEN" |

### 6.5 Webhook (`/api/webhook/whatsapp`)

- `GET`: verifikasi `hub.mode=subscribe` + `hub.verify_token == WA_VERIFY_TOKEN` → kembalikan `hub.challenge`.
- `POST`: verifikasi `X-Hub-Signature-256` (HMAC-SHA256 body dengan `WA_APP_SECRET`); tolak 401 bila tidak cocok.
- Idempoten: event diabaikan bila `wa_message_id` sudah ada di `messages`.
- Event status (`sent/delivered/read/failed`) → update `outbox`/`messages`.
- Pesan masuk → simpan ke `messages`, update `conversations.last_inbound_at`, lalu proses balasan (§6.6). Balas 200 cepat; pemrosesan AI dijalankan setelah response (job `ai_reply` diambil worker) supaya Meta tidak timeout.

### 6.6 Balasan AI (`lib/ai/`)

Urutan untuk tiap pesan masuk:
1. **Opt-out keyword** (`optout.ts`, tanpa AI): `stop`, `unsubscribe`, `berhenti`, `jangan kirim`, dll. (case-insensitive) → masukkan ke `opt_outs`, kirim satu konfirmasi singkat, lead `status = opted_out`, AI tidak dipanggil lagi untuk nomor ini.
2. Bila percakapan `mode = human` atau `needs_human` → jangan balas.
3. Bila `now - last_inbound_at > 24 jam` → jangan balas (tidak mungkin terjadi untuk pesan baru, tapi dijaga).
4. Panggil model `AI_MODEL` lewat 9Router (`/chat/completions`, header `X-9Router-Token-Saver: off` agar token saver 9Router tidak menyisipkan prompt yang merusak format) dengan: system prompt berisi **info produk/penawaran dari `/settings`**, nama bisnis lead, riwayat percakapan. 9Router tidak mendokumentasikan JSON mode, jadi format JSON diminta lewat prompt; objek JSON pertama di respons diekstrak lalu divalidasi zod:
   ```json
   { "reply": "string", "intent": "interested | not_interested | question | opt_out | needs_human" }
   ```
5. `intent = opt_out` → sama seperti langkah 1. `needs_human` → tidak kirim, tandai percakapan. Selain itu → kirim `reply` sebagai pesan teks, update `leads.intent`.
6. AI gagal/timeout/JSON tidak valid → tidak kirim apa pun, tandai `needs_human`.

Batas pengaman: maksimal 10 balasan AI per percakapan; setelah itu `needs_human`.

### 6.7 Inbox (`/inbox`)

Daftar percakapan (filter: semua / tertarik / butuh manusia), tampilan chat, tombol **Ambil alih** (`mode = human`, AI berhenti) dan **Serahkan ke AI**, kolom ketik balasan manual (hanya aktif dalam jendela 24 jam).

## 7. Skema data (Drizzle / SQLite)

```
searches        id, keyword, country, city?, radius_m?, max_results, status(queued|running|done|failed),
                cursor, result_count, error?, created_at
search_results  id, search_id→searches, place_id, name, address, category, city, lat, lng,
                phone_raw?, website?, UNIQUE(search_id, place_id)
leads           id, place_id UNIQUE, name, address, category, city, country, lat, lng, timezone,
                phone_e164?, phone_type, website?, wa_status(new|queued|contacted|invalid|skipped_landline|no_phone),
                intent?, status(active|opted_out), source_search_id, created_at
campaigns       id, name, template_name, template_lang, variable_map(json), status(running|paused|done), created_at
outbox          id, campaign_id, lead_id, status(pending|sending|sent|failed), attempts, send_after,
                wa_message_id?, last_error?, sent_at?
conversations   id, lead_id UNIQUE, mode(ai|human), needs_human bool, ai_reply_count, last_inbound_at?, updated_at
messages        id, conversation_id, direction(in|out), body, wa_message_id UNIQUE?, status?, author(lead|ai|human|template), created_at
opt_outs        phone_e164 PK, reason, created_at
jobs            id, type(ai_reply), payload(json), status, attempts, created_at
settings        key PK, value(json)   # info produk AI, batas harian, jeda, jam kirim
```

## 8. Testing

- **Unit (Vitest)**, semua API eksternal di-mock dengan fixture JSON:
  - `sweep`: urutan kota, dedupe `place_id`, berhenti di `max`, paginasi, resume dari `cursor`, `autoRadius`.
  - `normalize`: format E.164 untuk US/AE/ID, deteksi `FIXED_LINE`.
  - `schedule`: batas harian, jam kerja per zona waktu, jeda, penjadwalan ke jam 09:00 berikutnya.
  - `whatsapp/webhook`: verifikasi signature (valid/invalid), parsing pesan & status, idempotensi.
  - `whatsapp/errors`: pemetaan kode error → tindakan.
  - `ai/optout` dan `ai/responder` (client AI di-mock): opt-out, `needs_human`, JSON invalid, batas 10 balasan.
- **Integrasi**: alur penuh cari → simpan → kampanye → worker kirim → webhook pesan masuk → balasan AI, dengan database SQLite sementara dan semua API di-mock.
- **Uji manual nyata**: nomor tes gratis dari Meta + maksimal 5 nomor penerima terdaftar (nomor milik sendiri) sebelum kampanye sungguhan.

## 9. Prasyarat dari user

- Google Cloud project dengan **Places API (New)** aktif + API key + billing.
- **Meta Business** + aplikasi WhatsApp di developers.facebook.com: Phone Number ID, access token permanen (System User), App Secret, dan **minimal 1 template yang sudah disetujui** (kategori Marketing).
- 9Router berjalan (lokal `npm install -g 9router` lalu `9router`, dashboard `http://localhost:20128`) dengan minimal 1 provider terhubung + API key dari dashboard bila `REQUIRE_API_KEY=true`.
- Cloudflare Tunnel (lokal) atau VPS untuk URL webhook HTTPS publik.

## 10. Catatan risiko & kepatuhan

- Pesan pertama ke bisnis yang belum opt-in tetap berisiko dilaporkan sebagai spam; quality rating nomor WA bisa turun dan batas kirim diturunkan Meta. Mitigasi: batas harian rendah, template relevan dan personal, opt-out dihormati permanen, jeda otomatis saat Meta memberi sinyal kualitas.
- Aturan lokal (mis. TCPA di AS, aturan telemarketing UAE) menjadi tanggung jawab pengguna; app tidak melakukan panggilan atau SMS.
- Data Google Places tunduk pada ToS Google Maps Platform (mis. batasan caching jangka panjang selain `place_id`); v1 menyimpan data lead untuk keperluan outreach pribadi.
