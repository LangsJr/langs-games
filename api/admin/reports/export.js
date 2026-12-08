// api/admin/reports/export.js — GET /api/admin/reports/export?from=&to=
// Ekspor CSV (LAPOR-5). Kolom: tanggal, invoice, game, produk, User ID,
// total, modal, status. Periode maksimal 90 hari. WAJIB sesi admin.
'use strict';

const auth = require('../../../lib/adminAuth');
const reports = require('../../../lib/reports');
const http = require('../../../lib/adminHttp');

function csvCell(v) {
  let s = String(v == null ? '' : v);
  // Proteksi formula injection (OWASP CSV Injection): sel yang diawali
  // =, +, -, @, tab, atau CR bisa dieksekusi sebagai formula saat CSV
  // dibuka di Excel/Sheets. User ID game diisi pembeli tanpa pola ketat
  // untuk game tanpa user_id_pattern, jadi awalan berbahaya harus
  // dinetralkan dengan tanda kutip satu di depan (SEC-005).
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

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
    const header = ['tanggal', 'invoice', 'game', 'produk', 'user_id', 'total', 'modal', 'status'];
    const lines = [header.join(',')];
    const rows = built.ordersInRange.slice().sort((a, b) => new Date(a.created_at) - new Date(b.created_at));
    for (const o of rows) {
      lines.push([
        csvCell(new Date(o.created_at).toISOString().slice(0, 10)),
        csvCell(o.invoice_number),
        csvCell(o.game_name || o.game_slug || ''),
        csvCell(o.product_name || ''),
        csvCell(o.user_id_game || ''),
        csvCell(o.amount),
        csvCell(o.cost_price != null ? o.cost_price : ''),
        csvCell(o.status),
      ].join(','));
    }
    const csv = lines.join('\n');
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="laporan-' + built.summary.from + '-sd-' + built.summary.to + '.csv"');
    return res.status(200).send(csv);
  } catch (err) {
    return http.sendJson(res, 500, { error: 'Terjadi kesalahan, coba lagi sebentar lagi.' });
  }
};
