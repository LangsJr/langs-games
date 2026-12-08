// api/admin/orders.js — Endpoint admin untuk order (ADMIN-4/5/6/9).
// Semua rute WAJIB sesi admin (requireAdmin) sebelum logika apa pun.
//   GET  /api/admin/orders?status=&game=&from=&to=&q=  -> daftar (terbaru di atas)
//   GET  /api/admin/orders/:id                         -> detail lengkap
//   POST /api/admin/orders/:id/resend                  -> kirim ulang manual
//   POST /api/admin/orders/:id/refund  {note}          -> tandai refunded
// Rute juga menerima ?id= & ?action=resend|refund bila dipanggil lewat query.
'use strict';

const auth = require('../../lib/adminAuth');
const store = require('../../lib/store');
const digiflazz = require('../../lib/digiflazz');
const simulation = require('../../lib/simulation');
const http = require('../../lib/adminHttp');

// Kirim ulang lewat Digiflazz (atau simulasi). Mengembalikan
// { status: 'success'|'failed'|'processing', trxId, message }.
async function attemptResend(order) {
  const refId = order.invoice_number;
  const customerNo = order.server_id ? String(order.user_id_game) + String(order.server_id) : String(order.user_id_game);
  const sku = order.digiflazz_sku || '';
  if (!digiflazz.isConfigured()) {
    // Fail-closed seperti di duitku-callback: "sukses" simulasi hanya bila
    // mode simulasi aktif; bila tidak, tahan sebagai processing.
    if (simulation.isSimulationEnabled()) {
      const sim = digiflazz.simulateTopup(sku, customerNo, refId);
      return { status: 'success', trxId: sim.data.trx_id, message: sim.data.message, simulated: true };
    }
    return { status: 'processing', trxId: null, message: 'Supplier belum dikonfigurasi — pengiriman ditahan.', simulated: false };
  }
  const result = await digiflazz.request(
    process.env.DIGIFLAZZ_USERNAME, process.env.DIGIFLAZZ_API_KEY, 'topup',
    { buyer_sku_code: sku, customer_no: customerNo, ref_id: refId }
  );
  const data = (result && result.data) || {};
  if (data.status === 'Sukses' || data.status === 'success') {
    return { status: 'success', trxId: data.trx_id || null, message: data.message || 'Transaksi sukses.', simulated: false };
  }
  if (data.status === 'Pending' || data.status === 'pending') {
    return { status: 'processing', trxId: data.trx_id || null, message: data.message || 'Transaksi masih diproses.', simulated: false };
  }
  return { status: 'failed', trxId: data.trx_id || null, message: data.message || 'Digiflazz menolak transaksi.', simulated: false };
}

module.exports = async (req, res) => {
  try {
    // Proteksi admin dulu — sebelum logika apa pun.
    if (!auth.requireAdmin(req, res)) return;

    const segments = http.pathSegments(req, '/api/admin/orders');
    const qId = http.queryParam(req, 'id');
    const qAction = http.queryParam(req, 'action');
    const id = segments[0] || qId || '';
    const action = segments[1] || qAction || '';

    if (req.method === 'GET' && !id) {
      const orders = await store.listOrders({
        status: http.queryParam(req, 'status') || '',
        game: http.queryParam(req, 'game') || '',
        from: http.queryParam(req, 'from') || '',
        to: http.queryParam(req, 'to') || '',
        q: http.queryParam(req, 'q') || '',
      });
      return http.sendJson(res, 200, { orders, count: orders.length });
    }

    if (req.method === 'GET' && id && !action) {
      const order = await store.getOrderById(id);
      if (!order) return http.sendJson(res, 404, { error: 'Order tidak ditemukan.' });
      return http.sendJson(res, 200, { order });
    }

    if (req.method === 'POST' && id && action === 'resend') {
      const order = await store.getOrderById(id);
      if (!order) return http.sendJson(res, 404, { error: 'Order tidak ditemukan.' });
      // ADMIN-6: hanya failed atau processing yang tertahan; success ditolak.
      if (order.status === 'success') {
        return http.sendJson(res, 400, { error: 'Order sudah berhasil — kirim ulang tidak diperlukan.' });
      }
      if (order.status !== 'failed' && order.status !== 'processing') {
        return http.sendJson(res, 400, { error: 'Kirim ulang hanya untuk order gagal atau yang tertahan diproses.' });
      }
      let result;
      try {
        result = await attemptResend(order);
      } catch (err) {
        result = { status: 'processing', trxId: null, message: 'Error Digiflazz: ' + err.message, simulated: false };
      }
      const patch = {
        attempts: (order.attempts || 0) + 1,
        digiflazz_trx_id: result.trxId || order.digiflazz_trx_id || null,
        digiflazz_message: result.message,
      };
      if (result.status === 'success') {
        patch.status = 'success';
        patch.delivered_at = new Date().toISOString();
      } else if (result.status === 'failed') {
        patch.status = 'failed';
      } else {
        patch.status = 'processing';
      }
      const updated = await store.updateOrderById(id, patch);
      await store.logAudit('order.resend', 'orders', order.invoice_number, {
        from_status: order.status, to_status: patch.status,
        attempts: patch.attempts, trx_id: patch.digiflazz_trx_id,
        simulated: !!result.simulated,
      }, req.admin.email);
      return http.sendJson(res, 200, { order: updated, simulated: !!result.simulated });
    }

    if (req.method === 'POST' && id && action === 'refund') {
      const order = await store.getOrderById(id);
      if (!order) return http.sendJson(res, 404, { error: 'Order tidak ditemukan.' });
      const body = http.readJsonBody(req);
      const note = body && typeof body.note === 'string' ? body.note.trim() : '';
      if (!note) {
        return http.sendJson(res, 400, { error: 'Validasi gagal.', errors: { note: 'Catatan refund wajib diisi.' } });
      }
      if (order.status === 'refunded') {
        return http.sendJson(res, 400, { error: 'Order sudah ditandai refund.' });
      }
      const updated = await store.updateOrderById(id, {
        status: 'refunded',
        digiflazz_message: (order.digiflazz_message ? order.digiflazz_message + ' ' : '') + '[Refund] ' + note,
      });
      await store.logAudit('order.refund', 'orders', order.invoice_number, {
        from_status: order.status, to_status: 'refunded', note,
      }, req.admin.email);
      return http.sendJson(res, 200, { order: updated });
    }

    res.setHeader('Allow', 'GET, POST');
    return http.sendJson(res, 405, { error: 'Metode atau rute tidak diizinkan.' });
  } catch (err) {
    return http.sendJson(res, 500, { error: 'Terjadi kesalahan, coba lagi sebentar lagi.' });
  }
};
