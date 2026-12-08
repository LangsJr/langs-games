// api/digiflazz.js — POST /api/digiflazz
// Wrapper aksi Digiflazz untuk admin (dipakai Modul 3 nanti):
//   { action: "balance" }            -> cek saldo reseller
//   { action: "status", ref_id }     -> cek status transaksi
//   { action: "price-list" }         -> daftar produk + harga modal
//   { action: "topup", buyer_sku_code, customer_no, ref_id } -> kirim top-up
// Respons selalu menyertakan `simulated: true/false`.
// Bila env kosong -> hasil simulasi berlabel; bila env ada -> API asli.
//
// PROTEKSI (Modul 3): handler ini WAJIB sesi admin — requireAdmin()
// dipanggil sebelum logika apa pun. Request tanpa token admin yang valid
// ditolak 401. Aksi topup/cek saldo adalah operasi admin-only.
'use strict';

const adminAuth = require('../lib/adminAuth');
const digiflazz = require('../lib/digiflazz');
const simulation = require('../lib/simulation');

function readJsonBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string' && req.body.trim()) {
    try { return JSON.parse(req.body); } catch (e) { return null; }
  }
  return null;
}

module.exports = async (req, res) => {
  try {
    // Proteksi admin dulu — sebelum logika apa pun (Modul 3).
    if (!adminAuth.requireAdmin(req, res)) return;

    if (req.method !== 'POST') {
      res.setHeader('Allow', 'POST');
      return res.status(405).json({ error: 'Metode tidak diizinkan. Gunakan POST.' });
    }

    const body = readJsonBody(req);
    if (!body || typeof body.action !== 'string') {
      return res.status(400).json({ error: 'Field action wajib diisi.', errors: { action: 'action wajib salah satu: balance, status, price-list, topup.' } });
    }

    const action = body.action;
    const configured = digiflazz.isConfigured();
    const username = process.env.DIGIFLAZZ_USERNAME || '';
    const apiKey = process.env.DIGIFLAZZ_API_KEY || '';

    // Fail-closed: tanpa kredensial Digiflazz, hasil simulasi hanya bila
    // mode simulasi aktif; bila tidak, tolak dengan 503 yang jujur.
    if (!configured && !simulation.isSimulationEnabled()) {
      return res.status(503).json({ error: 'Digiflazz belum dikonfigurasi (DIGIFLAZZ_USERNAME / DIGIFLAZZ_API_KEY kosong) dan mode simulasi nonaktif.' });
    }

    if (action === 'balance') {
      if (!configured) return res.status(200).json(digiflazz.simulateBalance());
      const result = await digiflazz.request(username, apiKey, 'balance', {});
      return res.status(200).json(Object.assign({ simulated: false }, result));
    }

    if (action === 'price-list') {
      if (!configured) return res.status(200).json(digiflazz.simulatePriceList());
      const result = await digiflazz.request(username, apiKey, 'price-list', {});
      return res.status(200).json(Object.assign({ simulated: false }, result));
    }

    if (action === 'status') {
      if (!body.ref_id || typeof body.ref_id !== 'string') {
        return res.status(400).json({ error: 'Validasi gagal.', errors: { ref_id: 'ref_id wajib diisi.' } });
      }
      if (!configured) {
        return res.status(200).json({
          simulated: true,
          message: 'Mode Simulasi — bukan status asli.',
          data: { ref_id: body.ref_id, status: 'Sukses', trx_id: 'SIM-' + String(body.ref_id).replace(/[^A-Za-z0-9]/g, ''), message: 'Transaksi sukses (simulasi).' },
        });
      }
      const result = await digiflazz.request(username, apiKey, 'status', { ref_id: body.ref_id });
      return res.status(200).json(Object.assign({ simulated: false }, result));
    }

    if (action === 'topup') {
      const errors = {};
      if (!body.buyer_sku_code) errors.buyer_sku_code = 'buyer_sku_code wajib diisi.';
      if (!body.customer_no) errors.customer_no = 'customer_no wajib diisi.';
      if (!body.ref_id) errors.ref_id = 'ref_id wajib diisi.';
      if (Object.keys(errors).length > 0) {
        return res.status(400).json({ error: 'Validasi gagal.', errors });
      }
      if (!configured) {
        return res.status(200).json(digiflazz.simulateTopup(body.buyer_sku_code, body.customer_no, body.ref_id));
      }
      const result = await digiflazz.request(username, apiKey, 'topup', {
        buyer_sku_code: body.buyer_sku_code,
        customer_no: body.customer_no,
        ref_id: body.ref_id,
      });
      return res.status(200).json(Object.assign({ simulated: false }, result));
    }

    return res.status(400).json({ error: 'Action tidak dikenal.', errors: { action: 'action harus salah satu: balance, status, price-list, topup.' } });
  } catch (err) {
    console.error('digiflazz handler error:', err);
    return res.status(500).json({ error: 'Terjadi kesalahan, coba lagi sebentar lagi.' });
  }
};
