/**
 * Konfigurasi PWA Analisis Pencapaian Murid MIA (SMK Bagan Terap)
 * PENTING: Tiada API key AI di sini. Semua kunci AI disimpan di PropertiesService GAS.
 */
export const APP_CONFIG = {
  appName: 'Analisis Pencapaian Murid MIA',
  schoolName: 'SMK Bagan Terap',
  footerCredit: 'Cikgu Idham Aris (SMK Bagan Terap) · MIA',
  cacheVersion: 'e-brm-analisis-v1.0.0',

  // SHA-256 bagi "MIA-3341" selepas .trim().toUpperCase()
  adminPinSha256: '00bf56e7624eef22691ecc6c1beba59f222a3b94701d331a28b017326093b461',

  // URL Google Apps Script Web App (/exec) — boleh diubah oleh pengguna di Tetapan/localStorage
  defaultGasWebhookUrl: '',

  // Asal (origin) e-BRM induk yang dibenarkan untuk postMessage (biarkan '*' atau tetapkan origin tepat)
  allowedParentOrigins: ['*'],

  // Konfigurasi Firebase Web App (isi dengan projek Firebase sebenar apabila sedia)
  firebase: {
    apiKey: '',
    authDomain: '',
    projectId: '',
    storageBucket: '',
    messagingSenderId: '',
    appId: ''
  }
};

export const DEFAULT_GRADE_SCALE = {
  scaleId: 'spm-standard',
  name: 'Skala Gred Menengah Atas (SPM)',
  level: 'MENENGAH_ATAS',
  bands: [
    { grade: 'A+', min: 90, max: 100, point: 0, label: 'Cemerlang Tertinggi' },
    { grade: 'A', min: 80, max: 89, point: 1, label: 'Cemerlang Tinggi' },
    { grade: 'A-', min: 70, max: 79, point: 2, label: 'Cemerlang' },
    { grade: 'B+', min: 65, max: 69, point: 3, label: 'Kepujian Tertinggi' },
    { grade: 'B', min: 60, max: 64, point: 4, label: 'Kepujian Tinggi' },
    { grade: 'C+', min: 55, max: 59, point: 5, label: 'Kepujian Atas' },
    { grade: 'C', min: 50, max: 54, point: 6, label: 'Kepujian' },
    { grade: 'D', min: 45, max: 49, point: 7, label: 'Lulus Atas' },
    { grade: 'E', min: 40, max: 44, point: 8, label: 'Lulus' },
    { grade: 'G', min: 0, max: 39, point: 9, label: 'Gagal' }
  ]
};
