// api/admin/reports/summary.js — GET /api/admin/reports/summary?from=&to=
// Ringkasan penjualan (LAPOR-1 s.d. LAPOR-4): total order sukses, omzet,
// keuntungan (harga jual - harga modal), per game, per produk, per metode
// bayar, daftar order gagal + alasan. Periode maksimal 90 hari.
// WAJIB sesi admin.
'use strict';

const auth = require('../../../lib/adminAuth');
const reports = require('../../../lib/reports');
const http = require('../../../lib/adminHttp');

module.exports = async (req, res) => {
  try {
    if (!auth.requireAdmin(req, res)) return;
    if (req.method !== 'GET') {
      res.setHeader('Allow', 'GET');
      return http.sendJson(res, 405, { error: 'Metode tidak diizinkan. Gunakan GET.' });
    }
    let built;
    try {
      built = await reports.buildReport(http.queryParam(req, 'from') || '', http.queryParam(req, 'to') || '');
    } catch (err) {
      return http.sendJson(res, 400, { error: err.message });
    }
    return http.sendJson(res, 200, built.summary);
  } catch (err) {
    return http.sendJson(res, 500, { error: 'Terjadi kesalahan, coba lagi sebentar lagi.' });
  }
};
