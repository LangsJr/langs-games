// lib/simulation.js — Gerbang mode simulasi (FAIL-CLOSED di production).
// Jalur simulasi (callback Duitku tanpa signature, pengiriman Digiflazz
// palsu, login admin demo) hanya aktif bila SALAH SATU:
//   - env LANGSGAMES_SIMULATION=true (eksplisit, mis. untuk tes di staging), atau
//   - env LANGSGAMES_SIMULATION tidak disetel DAN NODE_ENV bukan 'production'
//     (pengembangan lokal + tes; NODE_ENV unset di mesin lokal).
// Di deployment production (Vercel menyetel NODE_ENV=production) tanpa flag
// eksplisit, semua jalur simulasi MATI: callback tanpa signature ditolak,
// pengiriman tanpa kredensial supplier ditahan (bukan sukses palsu),
// checkout tanpa Duitku gagal jujur, dan login demo dimatikan.
// Alasan: simulasi yang fail-open berarti siapa saja bisa menandai order
// lunas tanpa bayar, dan — bila Digiflazz sudah live sementara Duitku
// belum — memicu top-up asli tanpa pembayaran (lihat security/REPORT.md
// SEC-002/SEC-003).
'use strict';

function isSimulationEnabled() {
  if (process.env.LANGSGAMES_SIMULATION === 'true') return true;
  if (process.env.LANGSGAMES_SIMULATION === 'false') return false;
  return process.env.NODE_ENV !== 'production';
}

module.exports = { isSimulationEnabled };
