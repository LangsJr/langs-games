// api/checkout.js — POST /api/checkout
// Membuat order + transaksi Duitku, mengembalikan QRIS / tautan e-wallet.
// Mode LIVE bila env Duitku + Supabase tersedia; bila tidak, mode SIMULASI
// berlabel (order in-memory, QRIS simulasi). Tanpa login (guest checkout).
'use strict';

const crypto = require('crypto');
const store = require('../lib/store');
const duitku = require('../lib/duitku');
const notify = require('../lib/notify');

const PAYMENT_METHODS = ['QRIS', 'DANA', 'GOPAY', 'OVO'];
const WA_RE = /^(\+62|62|0)8[1-9][0-9]{6,11}$/;
const EXPIRY_MINUTES = 30;
const IDEMPOTENCY_MINUTES = 5;

// Rate limit sederhana in-memory: 10 checkout/menit/IP (PRD Bab 9.2).
const rateBuckets = new Map(); // ip -> [timestamp, ...]
function isRateLimited(ip) {
  const now = Date.now();
  const list = (rateBuckets.get(ip) || []).filter((t) => now - t < 60 * 1000);
  if (list.length >= 10) return true;
  list.push(now);
  rateBuckets.set(ip, list);
  return false;
}

function getClientIp(req) {
  const fwd = req.headers && req.headers['x-forwarded-for'];
  if (fwd) return String(fwd).split(',')[0].trim();
  return (req.socket && req.socket.remoteAddress) || 'unknown';
}

function readJsonBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string' && req.body.trim()) {
    try { return JSON.parse(req.body); } catch (e) { return null; }
  }
  return null;
}

function sendJson(res, status, obj) {
  res.status(status).json(obj);
}

// Invoice: LT-YYYYMMDD-XXXX (XXXX 4 karakter acak dari 0-9A-Z,
// ruang 36^4 = 1.679.616 per hari — bukan 4 digit (9.000/hari) yang
// mudah dipindai lewat /api/orders; lihat security/REPORT.md SEC-001).
// Cek duplikat.
const INVOICE_ALPHABET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
async function makeInvoice() {
  const now = new Date();
  const ymd = now.getFullYear().toString() +
    String(now.getMonth() + 1).padStart(2, '0') +
    String(now.getDate()).padStart(2, '0');
  for (let i = 0; i < 5; i++) {
    let suffix = '';
    for (let j = 0; j < 4; j++) suffix += INVOICE_ALPHABET[crypto.randomInt(0, INVOICE_ALPHABET.length)];
    const invoice = 'LT-' + ymd + '-' + suffix;
    const existing = await store.getOrderByInvoice(invoice);
    if (!existing) return invoice;
  }
  throw new Error('Gagal membuat nomor invoice unik.');
}

// Uji nilai terhadap pola regex game. Pola kosong/rusak = lewati (tidak
// boleh memblokir checkout karena data pola yang salah).
function matchesPattern(value, pattern) {
  if (!pattern) return true;
  try { return new RegExp(pattern).test(value); } catch (e) {
    console.error('Pola validasi game tidak valid, dilewati: ' + pattern);
    return true;
  }
}

// Kunci idempotency yang sedang diproses di instance ini (SEC-006).
// Cek-lalu-buat lewat findRecentPendingDuplicate tidak atomik: dua
// request bersamaan bisa sama-sama lolos sebelum order pertama tersimpan.
// Set ini menutup race itu di dalam satu instance (cek+set sinkron,
// tanpa await di antaranya). Antar-instance (serverless) tetap butuh
// constraint unik di database — lihat security/NEEDS-VALIDATION.md.
const inflightOrders = new Set();

module.exports = async (req, res) => {
  try {
    if (req.method !== 'POST') {
      res.setHeader('Allow', 'POST');
      return sendJson(res, 405, { error: 'Metode tidak diizinkan. Gunakan POST.' });
    }

    if (isRateLimited(getClientIp(req))) {
      return sendJson(res, 429, { error: 'Terlalu banyak permintaan. Coba lagi dalam satu menit.' });
    }

    const body = readJsonBody(req);
    if (!body) {
      return sendJson(res, 400, { error: 'Body JSON tidak valid.', errors: { body: 'Body harus JSON yang valid.' } });
    }

    // --- Validasi server-side (pesan per field) ---
    const errors = {};
    const gameSlug = typeof body.game_slug === 'string' ? body.game_slug.trim() : '';
    const productId = typeof body.product_id === 'string' ? body.product_id.trim() : '';
    const userIdGame = typeof body.user_id_game === 'string' ? body.user_id_game.trim() : '';
    const serverId = typeof body.server_id === 'string' ? body.server_id.trim() : '';
    const waNumber = typeof body.wa_number === 'string' ? body.wa_number.trim() : '';
    const paymentMethod = typeof body.payment_method === 'string' ? body.payment_method.trim().toUpperCase() : '';

    if (!gameSlug) errors.game_slug = 'Game wajib dipilih.';
    if (!productId) errors.product_id = 'Nominal wajib dipilih.';
    if (!userIdGame) errors.user_id_game = 'User ID game wajib diisi.';
    if (!waNumber) errors.wa_number = 'Nomor WhatsApp wajib diisi.';
    else if (!WA_RE.test(waNumber)) errors.wa_number = 'Nomor WhatsApp tidak valid. Contoh: 081234567890.';
    if (!paymentMethod) errors.payment_method = 'Pilih metode pembayaran.';
    else if (!PAYMENT_METHODS.includes(paymentMethod)) errors.payment_method = 'Metode pembayaran tidak didukung. Pilih QRIS, DANA, GoPay, atau OVO.';

    if (Object.keys(errors).length > 0) {
      return sendJson(res, 400, { error: 'Validasi gagal.', errors });
    }

    // --- Validasi game + produk aktif ---
    const game = await store.getGameBySlug(gameSlug);
    if (!game || game.is_active === false) {
      return sendJson(res, 404, { error: 'Game tidak ditemukan atau sedang tidak aktif.' });
    }
    const product = await store.getProductById(productId);
    if (!product || product.is_active === false) {
      return sendJson(res, 404, { error: 'Nominal tidak tersedia.' });
    }
    // Produk harus milik game yang dipilih.
    if (product.game_slug && product.game_slug !== gameSlug) {
      return sendJson(res, 404, { error: 'Nominal tidak tersedia untuk game ini.' });
    }
    if (game.needs_server && !serverId) {
      return sendJson(res, 400, { error: 'Validasi gagal.', errors: { server_id: 'Pilih server game kamu.' } });
    }
    // Validasi pola User ID + server_id di SERVER (PRD Bab 7.2 BAYAR-2).
    // Frontend juga memvalidasi, tapi validasi client bisa dilewati lewat
    // API langsung; tanpa ini User ID salah format bisa masuk pembayaran
    // lalu gagal di Digiflazz setelah uang masuk (SEC-004).
    if (!matchesPattern(userIdGame, game.user_id_pattern)) {
      return sendJson(res, 400, { error: 'Validasi gagal.', errors: { user_id_game: 'User ID tidak sesuai format game ini. Contoh: ' + (game.user_id_example || 'cek petunjuk User ID.') } });
    }
    if (game.needs_server && !matchesPattern(serverId, game.server_pattern)) {
      return sendJson(res, 400, { error: 'Validasi gagal.', errors: { server_id: 'Server/Zone ID tidak sesuai format. Contoh: 4 digit angka.' } });
    }
    const amount = Number(product.sell_price);
    if (!Number.isInteger(amount) || amount <= 0) {
      return sendJson(res, 500, { error: 'Harga produk tidak valid. Hubungi admin.' });
    }

    // Kunci in-flight (SEC-006): tolak duplikat yang sedang diproses di
    // instance ini sebelum cek duplikat 5 menit (yang tidak atomik).
    const idemKey = productId + '|' + userIdGame + '|' + waNumber;
    if (inflightOrders.has(idemKey)) {
      return sendJson(res, 409, { error: 'Order yang sama sedang diproses. Tunggu sebentar lalu coba lagi.' });
    }
    inflightOrders.add(idemKey);
    try {
    // --- Idempotency: order pending yang sama dalam 5 menit terakhir ---
    const duplicate = await store.findRecentPendingDuplicate(productId, userIdGame, waNumber, IDEMPOTENCY_MINUTES);
    if (duplicate) {
      return sendJson(res, 201, {
        invoice: duplicate.invoice_number,
        order_id: duplicate.id,
        amount: duplicate.amount,
        payment_method: duplicate.payment_method,
        qr_string: duplicate.qr_string || null,
        payment_url: duplicate.payment_url || null,
        expired_at: duplicate.expired_at,
        simulated: !store.isSupabaseConfigured() || !duitku.isConfigured(),
        duplicate: true,
        message: 'Order yang sama sudah dibuat dalam 5 menit terakhir.',
      });
    }

    // --- Buat order ---
    const invoice = await makeInvoice();
    const expiredAt = new Date(Date.now() + EXPIRY_MINUTES * 60 * 1000);
    const order = await store.createOrder({
      invoice_number: invoice,
      game_id: product.game_id || game.id,
      product_id: product.id,
      user_id_game: userIdGame,
      server_id: serverId || null,
      wa_number: waNumber,
      payment_method: paymentMethod,
      amount,
      status: 'pending_payment',
      digiflazz_ref_id: invoice,
      attempts: 0,
      expired_at: expiredAt.toISOString(),
      game_name: game.name,
      product_name: product.name,
      cost_price: product.price || null,
      digiflazz_sku: product.digiflazz_sku || null,
    });

    // Pemicu notifikasi email admin (PRD A11, OQ-7): layanan email belum
    // dipilih, jadi pemicu ini hanya dicatat di audit log (notify.js).
    await notify.queueEmailNotification(invoice, 'pending_payment', null);

    // --- Buat transaksi Duitku (atau simulasi) ---
    const host = req.headers && req.headers.host ? 'https://' + req.headers.host : '';
    let trx;
    try {
      trx = await duitku.createTransaction({
        merchantCode: process.env.DUITKU_MERCHANT_CODE || '',
        apiKey: process.env.DUITKU_API_KEY || '',
        amount,
        merchantOrderId: invoice,
        productDetails: product.name + ' — ' + game.name,
        phoneNumber: waNumber,
        paymentMethod,
        returnUrl: host ? host + '/#/order/' + invoice : '',
        callbackUrl: host ? host + '/api/duitku-callback' : '',
        sandbox: process.env.DUITKU_SANDBOX !== 'false',
      });
    } catch (err) {
      // Duitku gagal membuat transaksi -> order gagal (PRD Bab 11.3).
      console.error('Duitku createTransaction gagal untuk ' + invoice + ':', err.message);
      await store.updateOrder(invoice, { status: 'failed', digiflazz_message: 'Pembayaran tidak bisa dibuat: ' + err.message });
      return sendJson(res, 500, { error: 'Pembayaran tidak bisa dibuat, coba lagi atau hubungi admin.', invoice });
    }

    if (trx && trx.statusCode && trx.statusCode !== '00' && !trx.simulated) {
      console.error('Duitku menolak transaksi ' + invoice + ':', trx.statusMessage);
      await store.updateOrder(invoice, { status: 'failed', digiflazz_message: 'Duitku: ' + (trx.statusMessage || 'transaksi ditolak') });
      return sendJson(res, 500, { error: 'Pembayaran tidak bisa dibuat, coba lagi atau hubungi admin.', invoice });
    }

    // Simpan data bayar di order (mode simulasi saja; di Supabase kolom ini
    // tidak ada, jadi hanya dipakai untuk respons idempotency in-memory).
    if (!store.isSupabaseConfigured() && trx) {
      order.qr_string = trx.qrString || null;
      order.payment_url = trx.paymentUrl || null;
    }

    return sendJson(res, 201, {
      invoice,
      order_id: order.id,
      amount,
      payment_method: paymentMethod,
      qr_string: trx ? (trx.qrString || null) : null,
      payment_url: trx ? (trx.paymentUrl || null) : null,
      expired_at: expiredAt.toISOString(),
      simulated: Boolean(trx && trx.simulated),
      message: trx && trx.simulated ? 'Mode Simulasi — bukan transaksi asli. QRIS di atas hanya contoh.' : undefined,
    });
    } finally {
      inflightOrders.delete(idemKey);
    }
  } catch (err) {
    console.error('checkout error:', err);
    return sendJson(res, 500, { error: 'Terjadi kesalahan, coba lagi sebentar lagi.' });
  }
};
