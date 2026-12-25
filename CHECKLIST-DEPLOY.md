# Senarai Semak Integrasi, Pengujian & Pelancaran (Fasa 4)

## 1. Semakan Silang Prapelancaran

### A. Firestore & Firebase Auth
- [ ] Isi konfigurasi projek Firebase sebenar dalam `js/config.js` (`APP_CONFIG.firebase`).
- [ ] Aktifkan **Google Sign-In** di Firebase Console → Authentication → Sign-in method, dan tambah domain GitHub Pages (`<username>.github.io`) ke **Authorized domains**.
- [ ] Deploy `firestore.rules` dan `firestore.indexes.json` ke projek Firebase.
- [ ] Sahkan dokumen `/app_config_private/settings` hanya boleh dibaca/diubah oleh e-mel pentadbir yang disahkan (`idham.aris@gmail.com`).

### B. Google Apps Script (`/exec` & `PropertiesService`)
- [ ] Salin `gas/Code.gs` ke projek Apps Script.
- [ ] Tetapkan **Script Properties** (Project Settings → Script Properties) — **jangan simpan API key dalam repo GitHub**:
  - `CLAUDE_API_KEY` *(gunakan kunci baharu yang telah di-rotate)*
  - `CLAUDE_BASE_URL` = `https://space.stationine.com`
  - `CLAUDE_MODEL` = `claude-sonnet-4-5`
  - `GEMINI_API_KEY` *(pilihan fallback)*
  - `MASTER_SPREADSHEET_ID`
  - `REKOD_MURID_FOLDER_ID`
  - `WEBHOOK_SECRET` *(pilihan)*
- [ ] Deploy sebagai **Web App** (*Execute as: Me*, *Who has access: Anyone*) dan salin URL `/exec`.
- [ ] Masukkan URL `/exec` di **Panel AI & GAS** pada aplikasi (atau `APP_CONFIG.defaultGasWebhookUrl`).

### C. Service Worker Berversi
- [ ] Sahkan `CACHE_VERSION` dalam `sw.js` sepadan dengan `APP_CONFIG.cacheVersion` dalam `js/config.js` (`e-brm-analisis-v1.0.0`).
- [ ] Setiap kali ada kemas kini pengeluaran, naikkan versi (contoh `e-brm-analisis-v1.0.1`) supaya cache lama dipadam automatik ketika `activate`.

---

## 2. Pengujian Teras (Automatik & Manual)

### Ujian Automatik (CLI)
```bash
cd analisis-pencapaian-mia
node scripts/verify-integration.mjs
# Tambah --gas-url untuk uji endpoint GAS sebenar:
node scripts/verify-integration.mjs --gas-url "https://script.google.com/macros/s/<DEPLOYMENT_ID>/exec"
```

### Ujian Manual di Pelayar & dalam `iframe` e-BRM
- [ ] **Kunci Admin `MIA-3341`**: Uji input `mia-3341` (huruf kecil + ruang) → buka kunci berjaya; kod salah → kekal terkunci.
- [ ] **Mod `iframe` e-BRM**: Buka `index.html?embed=1` atau embed dalam e-BRM → header standalone hilang, hanya 1 toolbar nipis dipaparkan; klik **Skrin Penuh** menghantar `postMessage` `REQUEST_EXPAND`.
- [ ] **Auto-Jana Tab Sheets & Drive**: Klik **Auto-Jana Tab Sheets & Drive** → tab tersanitasi (`<= 95` aksara) & folder `Rekod Murid / Tahun / Kelas / Peperiksaan` tercipta.
- [ ] **Debounce 3s + `syncLock` + Retry**: Edit beberapa markah berturut-turut → status `Menunggu (3s)` → `Menyegerak...` → `Selesai` (menghantar `SYNC_DONE` ke e-BRM). Putuskan rangkaian untuk uji status `Gagal` + butang **Cuba Semula**.
- [ ] **Status Murid Khas (`TH`, `PM`, `PK`, `KC`)**: Sahkan `TH` dikecualikan secara lalai daripada GPMP & Purata dan berubah apabila kotak semak ditogol.
- [ ] **Merge/Remap Murid**: Buka **Merge / Remap Murid** dan gabungkan 2 rekod mirip → alias & markah bergabung tanpa duplikasi.
- [ ] **Cetak PDF 1 A4**: Klik **Cetak PDF 1 A4** → muat tepat 1 halaman A4 potret (margin `10mm`, graf SVG, pecahan kertas, ulasan AI, footer `Cikgu Idham Aris (SMK Bagan Terap) · MIA`).

---

## 3. Panduan 1 Batch Commit & Push ke GitHub Pages

```bash
cd analisis-pencapaian-mia
git init
git branch -M main
git add .
git commit -m "feat: release Analisis Pencapaian Murid MIA PWA v1.0.0"
git remote add origin https://github.com/<USERNAME>/<REPO>.git
git push -u origin main
```

Di GitHub → **Settings → Pages**:
- **Source**: `Deploy from a branch`
- **Branch**: `main` / `/ (root)` → **Save**.

---

## 4. Cara Hard Refresh / Clear Cache di e-BRM (Selepas Kemas Kini)

1. **Naikkan versi SW**: Tukar `CACHE_VERSION` dalam `sw.js` (dan `APP_CONFIG.cacheVersion` dalam `js/config.js`), kemudian *push* ke GitHub Pages.
2. **Pada Desktop (Chrome / Edge)**:
   - Buka PWA e-BRM → tekan **F12** (DevTools) → tab **Application** → **Service Workers** → klik **Unregister** pada worker `analisis-pencapaian-mia`.
   - Pergi ke **Storage** → klik **Clear site data** (atau tekan `Ctrl + Shift + R` / `Cmd + Shift + R` untuk Hard Reload).
3. **Pada Telefon (Android Chrome / PWA e-BRM)**:
   - Tutup sepenuhnya tetingkap PWA e-BRM, buka semula untuk mencetuskan `sw.js` Network-First, atau pergi ke *Site settings → Storage → Clear & reset*.
4. **Cache-bust URL `iframe` (jika e-BRM cache agresif)**:
   - Kemas kini atribut `src` iframe di e-BRM kepada `?embed=1&v=1.0.1`.
