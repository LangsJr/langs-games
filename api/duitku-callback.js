// api/duitku-callback.js — POST /api/webhook/duitku
// Vercel memetakan file ini ke URL /api/duitku-callback, jadi callbackUrl
// Duitku HARUS diisi: https://<domain>/api/duitku-callback
// Menerima callback Duitku, verifikasi signature, catat pembayaran, ubah
// order jadi paid, lalu picu pengiriman Digiflazz.
// Mode LIVE bila env Duitku + Digiflazz tersedia; bila tidak, mode SIMULASI
// (terima hanya bila body.simulated === true).
'use strict';

const store = require('../lib/store');
const duitku = require('../lib/duitku');
const digiflazz = require('../lib/digiflazz');
const notify = require('../lib/notify');
const simulation = require('../lib/simulation');

function readBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string' && req.body.trim()) {
    // Duitku mengirim form-urlencoded; terima juga JSON.
    if (req.body.trim().startsWith('{')) {
      try { return JSON.parse(req.body); } catch (e) { return null; }
    }
    const params = new URLSearchParams(req.body);
    const obj = {};
    for (const [k, v] of params.entries()) obj[k] = v;
    return obj;
  }
  return null;
}

function sendOk(res) {
  res.status(200).send('OK');
}

// Picu pengiriman Digiflazz untuk order yang sudah paid.
// Mengembalikan { status, trxId, message } untuk disimpan ke order.
// - Saldo < harga modal -> tahan 'processing' + pesan saldo habis.
// - Sukses -> 'success'. Gagal permanen -> 'failed'.
// - Timeout -> 'processing' + attempts + 1 (retry ditangani fungsi
//   terjadwal/manual, bukan di sini; lihat komentar di bawah).
async function deliver(order) {
  const refId = order.invoice_number;
  const customerNo = order.server_id ? order.user_id_game + order.server_id : order.user_id_game;
  const sku = order.digiflazz_sku || '';
  const costPrice = Number(order.cost_price || order.amount || 0);

  if (!digiflazz.isConfigured()) {
    // Fail-closed: tanpa kredensial Digiflazz, "sukses" simulasi hanya
    // boleh bila mode simulasi aktif. Bila pembayaran ASLI sudah masuk
    // sementara supplier belum dikonfigurasi, order DITAHAN (processing)
    // dengan alasan jujur — jangan pernah menandai sukses palsu.
    if (simulation.isSimulationEnabled()) {
      const sim = digiflazz.simulateTopup(sku, customerNo, refId);
      return { status: 'success', trxId: sim.data.trx_id, message: sim.message, simulated: true };
    }
    return { status: 'processing', trxId: null, message: 'Supplier belum dikonfigurasi — pengiriman ditahan.', simulated: false };
  }

  try {
    // KIRIM-5: cek saldo dulu; bila kurang dari harga modal, tahan order.
    const balance = await digiflazz.request(
      process.env.DIGIFLAZZ_USERNAME, process.env.DIGIFLAZZ_API_KEY, 'balance', {}
    );
    const deposit = Number(balance && balance.data && balance.data.deposit);
    if (Number.isFinite(deposit) && deposit < costPrice) {
      return { status: 'processing', trxId: null, message: 'saldo supplier habis', simulated: false };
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
    // Ditolak permanen (mis. User ID tidak ditemukan).
    return { status: 'failed', trxId: data.trx_id || null, message: data.message || 'Digiflazz menolak transaksi.', simulated: false };
  } catch (err) {
    if (err && (err.message.includes('Timeout') || err.code === 'ETIMEDOUT' || err.code === 'ECONNRESET')) {
      // Timeout -> tetap processing, attempts + 1. Retry otomatis (maks 3x,
      // jeda 30 dtk / 2 mnt / 5 mnt) ditangani fungsi terjadwal/manual
      // (Modul 3), bukan di callback ini, supaya callback Duitku cepat balas OK.
      return { status: 'processing', trxId: null, message: 'Timeout Digiflazz: ' + err.message, timeout: true, simulated: false };
    }
    throw err;
  }
}

module.exports = async (req, res) => {
  try {
    if (req.method !== 'POST') {
      res.setHeader('Allow', 'POST');
      return res.status(405).send('Metode tidak diizinkan. Gunakan POST.');
    }

    const body = readBody(req);
    if (!body) {
      return res.status(400).send('Body callback tidak valid.');
    }

    const merchantOrderId = String(body.merchantOrderId || '');
    const amount = Number(body.amount);
    if (!merchantOrderId) {
      return res.status(400).send('merchantOrderId wajib diisi.');
    }

    // --- Verifikasi signature ---
    if (duitku.isConfigured()) {
      if (!duitku.verifyCallback(body, process.env.DUITKU_API_KEY)) {
        console.error('Callback Duitku ditolak: signature tidak valid untuk ' + merchantOrderId);
        return res.status(403).send('Signature tidak valid.');
      }
    } else if (simulation.isSimulationEnabled()) {
      // Mode simulasi: terima hanya bila body.simulated === true.
      if (body.simulated !== true && body.simulated !== 'true') {
        console.error('Callback simulasi ditolak: body.simulated bukan true untuk ' + merchantOrderId);
        return res.status(403).send('Signature tidak valid (mode simulasi: kirim simulated: true).');
      }
    } else {
      // Fail-closed: Duitku belum dikonfigurasi DAN simulasi mati —
      // callback tanpa signature tidak boleh mengubah status order apa pun.
      console.error('Callback ditolak: Duitku belum dikonfigurasi dan mode simulasi nonaktif untuk ' + merchantOrderId);
      return res.status(503).send('Payment gateway belum dikonfigurasi.');
    }

    // --- Cari order ---
    const order = await store.getOrderByInvoice(merchantOrderId);
    if (!order) {
      return res.status(404).send('Order tidak ditemukan.');
    }

    // --- Idempotency: payment sukses dengan merchant_order_id sama sudah ada ---
    const existingPayment = await store.getPaymentByMerchantOrderId(merchantOrderId);
    if (existingPayment && existingPayment.status === 'success') {
      return sendOk(res); // balas OK tanpa proses ulang
    }

    // --- Cocokkan amount; bila beda, catat saja, JANGAN ubah status ---
    if (Number.isFinite(amount) && amount !== Number(order.amount)) {
      console.error('Amount callback tidak cocok untuk ' + merchantOrderId + ': callback ' + amount + ' vs order ' + order.amount);
      await store.logPayment({
        order_id: order.id,
        merchant_order_id: merchantOrderId,
        duitku_reference: body.reference || null,
        payment_method: body.paymentMethod || order.payment_method,
        amount: Number.isFinite(amount) ? amount : order.amount,
        status: 'failed',
        callback_payload: Object.assign({}, body, { _amount_mismatch: true }),
      });
      return sendOk(res); // balas OK agar Duitku tidak retry
    }

    // --- resultCode bukan "00": pembayaran gagal, order tetap pending_payment ---
    if (String(body.resultCode) !== '00') {
      await store.logPayment({
        order_id: order.id,
        merchant_order_id: merchantOrderId,
        duitku_reference: body.reference || null,
        payment_method: body.paymentMethod || order.payment_method,
        amount: Number.isFinite(amount) ? amount : order.amount,
        status: 'failed',
        callback_payload: body,
      });
      return sendOk(res);
    }

    // --- resultCode "00": bayar sukses ---
    await store.logPayment({
      order_id: order.id,
      merchant_order_id: merchantOrderId,
      duitku_reference: body.reference || null,
      payment_method: body.paymentMethod || order.payment_method,
      amount: Number.isFinite(amount) ? amount : order.amount,
      status: 'success',
      callback_payload: body,
    });
    await store.updateOrder(merchantOrderId, { status: 'paid', paid_at: new Date().toISOString() });

    // --- Picu pengiriman Digiflazz ---
    const freshOrder = await store.getOrderByInvoice(merchantOrderId);
    let result;
    try {
      result = await deliver(freshOrder);
    } catch (err) {
      console.error('Pengiriman Digiflazz error untuk ' + merchantOrderId + ':', err.message);
      await store.updateOrder(merchantOrderId, { status: 'processing', attempts: (freshOrder.attempts || 0) + 1, digiflazz_message: 'Error Digiflazz: ' + err.message });
      return sendOk(res);
    }

    if (result.status === 'success') {
      await store.updateOrder(merchantOrderId, {
        status: 'success',
        delivered_at: new Date().toISOString(),
        digiflazz_trx_id: result.trxId,
        digiflazz_message: result.message,
      });
    } else if (result.status === 'failed') {
      await store.updateOrder(merchantOrderId, {
        status: 'failed',
        digiflazz_trx_id: result.trxId,
        digiflazz_message: result.message,
      });
      // Pemicu notifikasi email admin untuk order gagal (PRD A11, OQ-7):
      // hanya dicatat di audit log sampai layanan email dipilih.
      await notify.queueEmailNotification(merchantOrderId, 'failed', result.message);
    } else {
      // processing: saldo habis, pending, atau timeout.
      const patch = { status: 'processing', digiflazz_trx_id: result.trxId, digiflazz_message: result.message };
      if (result.timeout) patch.attempts = (freshOrder.attempts || 0) + 1;
      await store.updateOrder(merchantOrderId, patch);
    }

    return sendOk(res);
  } catch (err) {
    console.error('duitku-callback error:', err);
    return res.status(500).send('Terjadi kesalahan internal.');
  }
};
