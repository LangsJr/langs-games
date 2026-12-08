// api/orders.js — GET /api/orders/:invoice
// Mengambil status + detail PUBLIK sebuah order berdasarkan nomor invoice.
// Invoice dibaca dari req.query.invoice ATAU dari path URL
// (/api/orders/LT-20261208-0001). Hanya data publik yang dikembalikan;
// TANPA data sensitif pembayaran (tanpa WA, tanpa payload callback).
// Bila order pending_payment dan sudah lewat expired_at -> ubah jadi expired
// dulu (lazy expiry).
'use strict';

const store = require('../lib/store');

const INVOICE_RE = /^LT-\d{8}-[0-9A-Z]{4}$/;

// Rate limit: 60 request/menit/IP (PRD Bab 10.2: maks 60/menit/IP pada
// endpoint publik). Sebelum perbaikan ini /api/orders TANPA rate limit,
// sehingga 9.000 invoice/hari bisa dipindai bebas (SEC-001).
const rateBuckets = new Map(); // ip -> [timestamp, ...]
function isRateLimited(ip) {
  const now = Date.now();
  const list = (rateBuckets.get(ip) || []).filter((t) => now - t < 60 * 1000);
  if (list.length >= 60) return true;
  list.push(now);
  rateBuckets.set(ip, list);
  return false;
}

function getClientIp(req) {
  // Entri pertama X-Forwarded-For adalah IP klien di Vercel (Vercel
  // menimpa header ini, tidak bisa dipalsukan) — lihat lib/adminAuth.js.
  const fwd = req.headers && req.headers['x-forwarded-for'];
  if (fwd) return String(fwd).split(',')[0].trim();
  return (req.socket && req.socket.remoteAddress) || 'unknown';
}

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

    if (isRateLimited(getClientIp(req))) {
      return res.status(429).json({ error: 'Terlalu banyak permintaan. Coba lagi dalam satu menit.' });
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
