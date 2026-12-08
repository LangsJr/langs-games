// lib/store.js — Akses data server-side (orders + payments + katalog).
// Bila env SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY tersedia -> Supabase REST API.
// Bila env kosong -> penyimpanan in-memory modul (MODE SIMULASI, hanya untuk
// pengembangan lokal; data hilang saat fungsi dingin / cold start Vercel).
// Semua fungsi async dan melempar error yang jelas bila gagal.
'use strict';

const SUPABASE_URL = process.env.SUPABASE_URL || '';
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || '';

function isSupabaseConfigured() {
  return Boolean(SUPABASE_URL && SERVICE_KEY);
}

// --- Katalog contoh (Mode Simulasi) — cerminan DEMO_GAMES Modul 1 ---
// product_id simulasi: "<slug>-<indeks nominal>", mis. "mobile-legends-0".
// Harga di sini harga contoh, bukan harga final; admin mengatur harga asli
// di Supabase saat go-live.
const DEMO_GAMES = [
  { slug: 'mobile-legends', name: 'Mobile Legends', needs_server: true, nominals: [
    { name: '86 Diamond', price: 22000, sku: 'ML86' }, { name: '172 Diamond', price: 43000, sku: 'ML172' },
    { name: '257 Diamond', price: 64000, sku: 'ML257' }, { name: '706 Diamond', price: 172000, sku: 'ML706' },
    { name: '1050 Diamond', price: 256000, sku: 'ML1050' }, { name: '2195 Diamond', price: 525000, sku: 'ML2195' },
    { name: 'Twilight Pass', price: 128000, sku: 'MLTW' }, { name: 'Weekly Diamond Pass', price: 27000, sku: 'MLWK' } ] },
  { slug: 'free-fire', name: 'Free Fire', needs_server: false, nominals: [
    { name: '50 Diamond', price: 7000, sku: 'FF50' }, { name: '140 Diamond', price: 18000, sku: 'FF140' },
    { name: '355 Diamond', price: 45000, sku: 'FF355' }, { name: '720 Diamond', price: 89000, sku: 'FF720' },
    { name: '1450 Diamond', price: 175000, sku: 'FF1450' }, { name: '2180 Diamond', price: 260000, sku: 'FF2180' },
    { name: 'Membership Mingguan', price: 29000, sku: 'FFWM' }, { name: 'Membership Bulanan', price: 89000, sku: 'FFMB' } ] },
  { slug: 'pubg-mobile', name: 'PUBG Mobile', needs_server: false, nominals: [
    { name: '60 UC', price: 14000, sku: 'PUBG60' }, { name: '300 UC', price: 72000, sku: 'PUBG300' },
    { name: '600 UC', price: 145000, sku: 'PUBG600' }, { name: '1500 UC', price: 355000, sku: 'PUBG1500' },
    { name: '3000 UC', price: 705000, sku: 'PUBG3000' }, { name: '6000 UC', price: 1400000, sku: 'PUBG6000' } ] },
  { slug: 'genshin-impact', name: 'Genshin Impact', needs_server: true, nominals: [
    { name: '60 Genesis Crystal', price: 15000, sku: 'GEN60' }, { name: '330 Genesis Crystal', price: 75000, sku: 'GEN330' },
    { name: '1090 Genesis Crystal', price: 240000, sku: 'GEN1090' }, { name: '2240 Genesis Crystal', price: 490000, sku: 'GEN2240' },
    { name: '3880 Genesis Crystal', price: 750000, sku: 'GEN3880' }, { name: 'Blessing of the Welkin Moon', price: 75000, sku: 'GENWLK' } ] },
  { slug: 'honor-of-kings', name: 'Honor of Kings', needs_server: false, nominals: [
    { name: '16 Token', price: 4000, sku: 'HOK16' }, { name: '80 Token', price: 15000, sku: 'HOK80' },
    { name: '240 Token', price: 45000, sku: 'HOK240' }, { name: '400 Token', price: 74000, sku: 'HOK400' },
    { name: '800 Token', price: 148000, sku: 'HOK800' }, { name: '2400 Token', price: 440000, sku: 'HOK2400' } ] },
  { slug: 'roblox', name: 'Roblox', needs_server: false, nominals: [
    { name: '80 Robux', price: 13000, sku: 'RBX80' }, { name: '400 Robux', price: 65000, sku: 'RBX400' },
    { name: '800 Robux', price: 125000, sku: 'RBX800' }, { name: '1700 Robux', price: 260000, sku: 'RBX1700' },
    { name: '4500 Robux', price: 680000, sku: 'RBX4500' } ] },
  { slug: 'valorant', name: 'Valorant', needs_server: false, nominals: [
    { name: '475 Points', price: 55000, sku: 'VAL475' }, { name: '1000 Points', price: 110000, sku: 'VAL1000' },
    { name: '2050 Points', price: 220000, sku: 'VAL2050' }, { name: '3650 Points', price: 385000, sku: 'VAL3650' },
    { name: '5350 Points', price: 550000, sku: 'VAL5350' }, { name: '11000 Points', price: 1100000, sku: 'VAL11000' } ] },
  { slug: 'blood-strike', name: 'Blood Strike', needs_server: false, nominals: [
    { name: '100 Gold', price: 15000, sku: 'BS100' }, { name: '300 Gold', price: 43000, sku: 'BS300' },
    { name: '500 Gold', price: 70000, sku: 'BS500' }, { name: '1000 Gold', price: 135000, sku: 'BS1000' } ] },
  { slug: 'ragnarok-m', name: 'Ragnarok M', needs_server: false, nominals: [
    { name: '30 BCC', price: 15000, sku: 'ROM30' }, { name: '60 BCC', price: 29000, sku: 'ROM60' },
    { name: '300 BCC', price: 145000, sku: 'ROM300' }, { name: '980 BCC', price: 460000, sku: 'ROM980' } ] },
  { slug: 'arena-of-valor', name: 'Arena of Valor', needs_server: false, nominals: [
    { name: '40 Voucher', price: 10000, sku: 'AOV40' }, { name: '90 Voucher', price: 22000, sku: 'AOV90' },
    { name: '230 Voucher', price: 55000, sku: 'AOV230' }, { name: '470 Voucher', price: 110000, sku: 'AOV470' } ] },
  { slug: 'call-of-duty-mobile', name: 'Call of Duty Mobile', needs_server: false, nominals: [
    { name: '80 CP', price: 15000, sku: 'COD80' }, { name: '400 CP', price: 75000, sku: 'COD400' },
    { name: '800 CP', price: 145000, sku: 'COD800' }, { name: '2000 CP', price: 360000, sku: 'COD2000' } ] },
  { slug: 'zenless-zone-zero', name: 'Zenless Zone Zero', needs_server: false, nominals: [
    { name: '60 Monochrome', price: 15000, sku: 'ZZZ60' }, { name: '330 Monochrome', price: 75000, sku: 'ZZZ330' },
    { name: '1090 Monochrome', price: 240000, sku: 'ZZZ1090' }, { name: '2240 Monochrome', price: 490000, sku: 'ZZZ2240' } ] },
];

// Cari produk contoh dari katalog demo. Mengembalikan null bila tidak ada.
function getDemoProductById(productId) {
  for (const game of DEMO_GAMES) {
    for (let i = 0; i < game.nominals.length; i++) {
      if (game.slug + '-' + i === productId) {
        const n = game.nominals[i];
        return {
          id: productId, game_id: 'demo-' + game.slug, game_slug: game.slug,
          game_name: game.name, name: n.name, sell_price: n.price,
          price: n.price, digiflazz_sku: n.sku, is_active: true,
          needs_server: game.needs_server,
        };
      }
    }
  }
  return null;
}

function getDemoGameBySlug(slug) {
  const g = DEMO_GAMES.find((x) => x.slug === slug);
  return g ? { id: 'demo-' + g.slug, slug: g.slug, name: g.name, is_active: true, needs_server: g.needs_server } : null;
}

// --- Penyimpanan in-memory (mode simulasi) ---
const memOrders = new Map(); // invoice_number -> order
const memPayments = []; // array payment

// --- Helper Supabase REST ---
async function sb(path, options) {
  const res = await fetch(SUPABASE_URL.replace(/\/$/, '') + '/rest/v1/' + path, Object.assign({
    headers: {
      apikey: SERVICE_KEY,
      Authorization: 'Bearer ' + SERVICE_KEY,
      'Content-Type': 'application/json',
      Prefer: 'return=representation',
    },
  }, options || {}));
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch (e) { /* biarkan data null */ }
  if (!res.ok) {
    throw new Error('Supabase error ' + res.status + ': ' + (data && data.message ? data.message : text.slice(0, 200)));
  }
  return data;
}

// Ambil order berdasarkan invoice. Mengembalikan null bila tidak ditemukan.
// Di mode Supabase, nama game/produk ikut diambil lewat join.
async function getOrderByInvoice(invoice) {
  if (!invoice) return null;
  if (isSupabaseConfigured()) {
    const rows = await sb(
      'orders?invoice_number=eq.' + encodeURIComponent(invoice) +
      '&select=*,products(name,sell_price,price,digiflazz_sku,games(name,slug))'
    );
    const row = rows && rows[0];
    if (!row) return null;
    if (row.products) {
      row.product_name = row.products.name;
      row.cost_price = row.products.price;
      row.digiflazz_sku = row.digiflazz_sku || row.products.digiflazz_sku;
      if (row.products.games) row.game_name = row.products.games.name;
    }
    return row;
  }
  return memOrders.get(invoice) || null;
}

// Buat order baru. `order` memakai nama kolom skema PRD Bab 9.1
// (invoice_number, game_id, product_id, user_id_game, server_id, wa_number,
// payment_method, amount, status, digiflazz_ref_id, attempts).
// Field tambahan (game_name, product_name, cost_price, digiflazz_sku,
// expired_at) disimpan di memori untuk mode simulasi; di Supabase hanya
// kolom skema yang dikirim.
async function createOrder(order) {
  const now = new Date().toISOString();
  if (isSupabaseConfigured()) {
    const payload = {
      invoice_number: order.invoice_number,
      game_id: order.game_id,
      product_id: order.product_id,
      user_id_game: order.user_id_game,
      server_id: order.server_id || null,
      wa_number: order.wa_number,
      payment_method: order.payment_method,
      amount: order.amount,
      status: order.status || 'pending_payment',
      digiflazz_ref_id: order.digiflazz_ref_id || order.invoice_number,
      attempts: order.attempts || 0,
    };
    const rows = await sb('orders', { method: 'POST', body: JSON.stringify(payload) });
    const created = rows && rows[0];
    if (!created) throw new Error('Supabase tidak mengembalikan order yang dibuat.');
    created.expired_at = order.expired_at || null;
    created.game_name = order.game_name || null;
    created.product_name = order.product_name || null;
    created.cost_price = order.cost_price || null;
    created.digiflazz_sku = order.digiflazz_sku || null;
    return created;
  }
  if (memOrders.has(order.invoice_number)) {
    throw new Error('Invoice duplikat: ' + order.invoice_number);
  }
  const created = Object.assign({
    id: 'sim-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8),
    status: 'pending_payment',
    attempts: 0,
    digiflazz_ref_id: order.invoice_number,
    created_at: now,
    updated_at: now,
    paid_at: null,
    delivered_at: null,
    digiflazz_trx_id: null,
    digiflazz_message: null,
  }, order);
  memOrders.set(created.invoice_number, created);
  return created;
}

// Perbarui order berdasarkan invoice. `patch` berisi kolom yang diubah.
async function updateOrder(invoice, patch) {
  if (isSupabaseConfigured()) {
    const allowed = ['status', 'digiflazz_trx_id', 'digiflazz_message', 'attempts', 'paid_at', 'delivered_at'];
    const body = {};
    for (const key of allowed) {
      if (patch[key] !== undefined) body[key] = patch[key];
    }
    body.updated_at = new Date().toISOString();
    const rows = await sb(
      'orders?invoice_number=eq.' + encodeURIComponent(invoice),
      { method: 'PATCH', body: JSON.stringify(body) }
    );
    const updated = rows && rows[0];
    if (!updated) throw new Error('Order tidak ditemukan di Supabase: ' + invoice);
    return getOrderByInvoice(invoice);
  }
  const order = memOrders.get(invoice);
  if (!order) throw new Error('Order tidak ditemukan: ' + invoice);
  Object.assign(order, patch, { updated_at: new Date().toISOString() });
  return order;
}

// Catat pembayaran (tabel payments, skema PRD Bab 9.1).
async function logPayment(payment) {
  const now = new Date().toISOString();
  if (isSupabaseConfigured()) {
    const payload = {
      order_id: payment.order_id,
      merchant_order_id: payment.merchant_order_id,
      duitku_reference: payment.duitku_reference || null,
      payment_method: payment.payment_method,
      amount: payment.amount,
      fee: payment.fee || 0,
      status: payment.status || 'pending',
      callback_payload: payment.callback_payload || null,
    };
    const rows = await sb('payments', { method: 'POST', body: JSON.stringify(payload) });
    return (rows && rows[0]) || payload;
  }
  const record = Object.assign({ id: 'sim-pay-' + Date.now().toString(36), created_at: now, updated_at: now }, payment);
  memPayments.push(record);
  return record;
}

// Cari payment berdasarkan merchant_order_id (untuk idempotency callback).
async function getPaymentByMerchantOrderId(merchantOrderId) {
  if (isSupabaseConfigured()) {
    const rows = await sb('payments?merchant_order_id=eq.' + encodeURIComponent(merchantOrderId) + '&select=*&order=created_at.desc&limit=1');
    return (rows && rows[0]) || null;
  }
  for (let i = memPayments.length - 1; i >= 0; i--) {
    if (memPayments[i].merchant_order_id === merchantOrderId) return memPayments[i];
  }
  return null;
}

// Cari order pending_payment dengan kombinasi produk + User ID + WA yang sama
// dalam N menit terakhir (idempotency checkout, PRD Bab 7.2 BAYAR-5).
async function findRecentPendingDuplicate(productId, userIdGame, waNumber, minutes) {
  const cutoff = Date.now() - minutes * 60 * 1000;
  if (isSupabaseConfigured()) {
    const rows = await sb(
      'orders?status=eq.pending_payment&product_id=eq.' + encodeURIComponent(productId) +
      '&user_id_game=eq.' + encodeURIComponent(userIdGame) +
      '&wa_number=eq.' + encodeURIComponent(waNumber) +
      '&created_at=gte.' + encodeURIComponent(new Date(cutoff).toISOString()) +
      '&select=*&order=created_at.desc&limit=1'
    );
    return (rows && rows[0]) || null;
  }
  for (const order of memOrders.values()) {
    if (order.status === 'pending_payment' && order.product_id === productId &&
        order.user_id_game === userIdGame && order.wa_number === waNumber &&
        new Date(order.created_at).getTime() >= cutoff) {
      return order;
    }
  }
  return null;
}

// Ambil produk aktif berdasarkan id (Supabase) atau katalog demo (simulasi).
async function getProductById(productId) {
  if (isSupabaseConfigured()) {
    const rows = await sb(
      'products?id=eq.' + encodeURIComponent(productId) +
      '&select=*,games(id,slug,name,is_active,needs_server)'
    );
    const row = rows && rows[0];
    if (!row) return null;
    if (row.games) {
      row.game_slug = row.games.slug;
      row.game_name = row.games.name;
      row.game_active = row.games.is_active;
      row.needs_server = row.games.needs_server;
    }
    return row;
  }
  return getDemoProductById(productId);
}

// Ambil game aktif berdasarkan slug.
async function getGameBySlug(slug) {
  if (isSupabaseConfigured()) {
    const rows = await sb('games?slug=eq.' + encodeURIComponent(slug) + '&select=*');
    return (rows && rows[0]) || null;
  }
  return getDemoGameBySlug(slug);
}

module.exports = {
  isSupabaseConfigured,
  getOrderByInvoice,
  createOrder,
  updateOrder,
  logPayment,
  getPaymentByMerchantOrderId,
  findRecentPendingDuplicate,
  getProductById,
  getGameBySlug,
  getDemoProductById,
  getDemoGameBySlug,
};
