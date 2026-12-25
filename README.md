# Analisis Pencapaian Murid MIA — SMK Bagan Terap

Aplikasi Web & PWA modular untuk analisis pencapaian peperiksaan murid, direka khusus untuk dihoskan di **GitHub Pages** dan di-*embed* (`<iframe>`) dalam **PWA e-BRM MIA**.

## 1. Struktur Folder & Fail (Serasi GitHub Pages)

Semua laluan menggunakan *relative paths* (`./...`) bersama `.nojekyll` supaya berfungsi lancar di sub-laluan GitHub Pages (`https://<username>.github.io/<repo>/`) dan di dalam `<iframe>` e-BRM:

```text
analisis-pencapaian-mia/
├── .nojekyll                      # Elak pemprosesan Jekyll pada GitHub Pages
├── README.md                      # Dokumentasi seni bina & skema pangkalan data
├── index.html                     # Shell PWA utama + mod iframe e-BRM + templat cetak 1 A4
├── manifest.webmanifest           # Manifest PWA (tema #0B0D14, standalone)
├── sw.js                          # Service Worker berversi (e-brm-analisis-v1.0.0)
├── firestore.rules                # Peraturan keselamatan Firestore (skor audit: 4/5)
├── firestore.indexes.json         # Indeks komposit Firestore (markah, murid & collectionGroup)
├── css/
│   ├── tokens.css                 # Warna identiti e-BRM (#0B0D14 / #11131D), grid 1px, tabular-nums
│   ├── layout.css                 # Mod standalone vs toolbar nipis iframe + laci tindakan AI (drawer)
│   ├── table.css                  # Jadual markah (sticky header & sticky lajur nama, lencana TH/PM/PK/KC)
│   └── print-a4.css               # @page { size: A4 portrait; margin: 10mm; } + break-inside: avoid
├── js/
│   ├── app.js                     # Bootstrap aplikasi, pengesanan iframe & pendaftaran Service Worker
│   ├── config.js                  # Konfigurasi Firebase, versi cache & hash SHA-256 kod MIA-3341
│   ├── core/
│   │   ├── admin-lock.js          # Normalisasi (trim + uppercase) & semakan SHA-256 Web Crypto (MIA-3341)
│   │   ├── iframe-bridge.js       # Pengesanan iframe & postMessage dua hala (SYNC_DONE, REQUEST_EXPAND)
│   │   ├── grading.js             # Wajaran 2 t.p. per kertas, bundar jumlah akhir, GPMP & polisi TH/PM/PK/KC
│   │   └── student-identity.js    # studentId dalaman, normalizedName & resolusi Merge/Remap merentas tahun
│   ├── services/
│   │   ├── firebase.js            # Firebase Auth (Google Sign-In) + Firestore Offline Persistence
│   │   ├── gas-client.js          # Panggilan proxy AI & webhook GAS + fallback manual segera
│   │   └── sync-engine.js         # Auto-sync debounce 3 saat + syncLock per (year, classId, examId)
│   └── ui/
│       ├── toolbar.js             # Toolbar nipis iframe (Nama Ujian, Kunci Admin, Auto-Sync, Cetak 1 A4)
│       ├── score-table.js         # Input manual, import CSV/Excel & pratonton baris merah/kuning AI
│       ├── exam-settings.js       # Tetapan peperiksaan fleksibel (subjek, kelas, kertas, skala gred, polisi TH)
│       ├── student-merge.js       # Antara muka Merge/Remap manual nama murid mirip merentas tahun
│       ├── ai-drawer.js           # Panel/laci tindakan AI (Ekstrak Gambar/PDF, Ulasan AI, Rumusan OPR)
│       └── print-report.js        # Laporan 1 A4 individu (graf kemajuan SVG, pecahan kertas) & ringkasan kelas
├── assets/
│   └── icons/
│       ├── favicon.svg
│       ├── icon-192.png
│       └── icon-512.png
└── gas/                           # Kod Google Apps Script (disalin ke script.google.com, bukan dihoskan statik)
    ├── appsscript.json
    ├── Code.gs                    # Router doPost/doGet & pengesahan panggilan
    ├── AiProxy.gs                 # Proxy AI guna PropertiesService (tiada API key di frontend/GitHub)
    ├── SheetsWebhook.gs           # Auto-jana tab Sheets (sanitasi \ / ? * [ ] :, <= 95 aksara) & sync markah
    └── DriveExport.gs             # Auto-folder Tahun > Kelas > Peperiksaan & simpan PDF ke "Rekod Murid"
```

## 2. Hash SHA-256 Kod Admin (`MIA-3341`)

- Input dinormalkan: `input.trim().toUpperCase()` → `"MIA-3341"`
- Digest SHA-256: `00bf56e7624eef22691ecc6c1beba59f222a3b94701d331a28b017326093b461`

---
Cikgu Idham Aris (SMK Bagan Terap) · MIA
