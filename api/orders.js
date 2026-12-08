// api/orders.js — GET /api/orders/:invoice
// Mengambil status + detail PUBLIK sebuah order berdasarkan nomor invoice.
// Invoice dibaca dari req.query.invoice ATAU dari path URL
// (/api/orders/LT-20261208-0001). Hanya data publik yang dikembalikan;
// TANPA data sensitif pembayaran (tanpa WA, tanpa payload callback).
// Bila order pending_payment dan sudah lewat expired_at -> ubah jadi expired
// dulu (lazy expiry).
'use strict';

const store = require('./lib/store');

const INVOICE_RE = /^LT-\d{8}-\d{4}$/;

function publicOrder(order) {
  const out = {
    invoice: order.invoice_number,
    game: order.game_name || null,
    product: order.product_name || null,
    user_id_game: order.user_id_game,
    amount: order.amount,
    payment_method: order.payment_method,
    status: order.status,
    created_at: order.created_at,
    paid_at: order.paid_at || null,
    delivered_at: order.delivered_at || null,
    expired_at: order.expired_at || null,
  };
  if (order.status === 'failed' && order.digiflazz_message) {
    out.digiflazz_message = order.digiflazz_message;
  }
  return out;
}

module.exports = async (req, res) => {
  try {
    if (req.method !== 'GET') {
      res.setHeader('Allow', 'GET');
      return res.status(405).json({ error: 'Metode tidak diizinkan. Gunakan GET.' });
    }

    // Invoice dari query ?invoice= atau dari path /api/orders/<invoice>.
    let invoice = '';
    if (req.query && req.query.invoice) invoice = String(req.query.invoice).trim();
    if (!invoice && req.url) {
      const path = String(req.url).split('?')[0];
      const parts = path.split('/').filter(Boolean);
      const last = parts[parts.length - 1];
      if (last && last !== 'orders') invoice = decodeURIComponent(last);
    }
    if (!invoice || !INVOICE_RE.test(invoice)) {
      return res.status(404).json({ error: 'Pesanan tidak ditemukan.' });
    }

    let order = await store.getOrderByInvoice(invoice);
    if (!order) {
      return res.status(404).json({ error: 'Pesanan tidak ditemukan.' });
    }

    // Lazy expiry: pending_payment yang sudah lewat expired_at -> expired.
    if (order.status === 'pending_payment' && order.expired_at && new Date(order.expired_at).getTime() < Date.now()) {
      order = await store.updateOrder(invoice, { status: 'expired' });
    }

    return res.status(200).json(publicOrder(order));
  } catch (err) {
    console.error('orders error:', err);
    return res.status(500).json({ error: 'Terjadi kesalahan, coba lagi sebentar lagi.' });
  }
};
