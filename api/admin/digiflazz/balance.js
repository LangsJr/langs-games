// api/admin/digiflazz/balance.js — GET /api/admin/digiflazz/balance
// Cek saldo Digiflazz (ADMIN-8). Menyertakan flag `simulated` dan ambang
// peringatan `low_balance_threshold` dari admin_settings. Bila saldo di
// bawah ambang, respons menyertakan `warning`. WAJIB sesi admin.
'use strict';

const auth = require('../../../lib/adminAuth');
const store = require('../../../lib/store');
const digiflazz = require('../../../lib/digiflazz');
const simulation = require('../../../lib/simulation');
const http = require('../../../lib/adminHttp');

module.exports = async (req, res) => {
  try {
    if (!auth.requireAdmin(req, res)) return;
    if (req.method !== 'GET') {
      res.setHeader('Allow', 'GET');
      return http.sendJson(res, 405, { error: 'Metode tidak diizinkan. Gunakan GET.' });
    }
    const thresholdRaw = await store.getAdminSetting('low_balance_threshold', '100000');
    const threshold = Number(thresholdRaw) || 100000;
    // Fail-closed: tanpa kredensial Digiflazz, saldo simulasi hanya bila
    // mode simulasi aktif.
    if (!digiflazz.isConfigured() && !simulation.isSimulationEnabled()) {
      return http.sendJson(res, 503, { error: 'Digiflazz belum dikonfigurasi (DIGIFLAZZ_USERNAME / DIGIFLAZZ_API_KEY kosong) dan mode simulasi nonaktif.' });
    }
    let result;
    if (!digiflazz.isConfigured()) {
      result = digiflazz.simulateBalance();
    } else {
      result = await digiflazz.request(
        process.env.DIGIFLAZZ_USERNAME, process.env.DIGIFLAZZ_API_KEY, 'balance', {}
      );
    }
    const deposit = Number(result && result.data && result.data.deposit);
    const balance = Number.isFinite(deposit) ? deposit : null;
    return http.sendJson(res, 200, {
      balance,
      currency: (result && result.data && result.data.currency) || 'IDR',
      simulated: !digiflazz.isConfigured(),
      low_balance_threshold: threshold,
      warning: balance != null && balance < threshold
        ? 'Saldo Digiflazz di bawah ambang Rp' + threshold.toLocaleString('id-ID') + '. Segera isi saldo supplier.'
        : null,
      message: result && result.message ? result.message : undefined,
    });
  } catch (err) {
    return http.sendJson(res, 500, { error: 'Saldo tidak bisa dimuat. Coba lagi sebentar lagi.' });
  }
};
