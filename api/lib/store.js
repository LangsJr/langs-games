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

// Pola validasi User ID per game (cerminan DEMO_GAMES di frontend,
// app/public/index.html — HARUS sama persis, karena checkout server-side
// memvalidasi user_id_game terhadap pola ini, PRD Bab 7.2 BAYAR-2).
// server_pattern hanya ada untuk game yang Zone/Server ID-nya berformat
// tetap (Mobile Legends: 4 digit). Di Supabase, pola dibaca dari kolom
// games.user_id_pattern; server_pattern tidak ada di skema PRD, jadi
// validasi format server hanya berlaku untuk katalog demo.
const USER_ID_PATTERNS = {
  'mobile-legends': { pattern: '^\\d{5,12}$', example: '12345678 (Zone ID: 1234)', server_pattern: '^\\d{4}$' },
  'free-fire': { pattern: '^\\d{9,11}$', example: '123456789' },
  'pubg-mobile': { pattern: '^\\d{5,12}$', example: '5123456789' },
  'genshin-impact': { pattern: '^\\d{9}$', example: '800123456 (Server Asia)' },
  'honor-of-kings': { pattern: '^\\d{9,11}$', example: '123456789' },
  'roblox': { pattern: '^[A-Za-z0-9_]{3,20}$', example: 'namaakun123' },
  'valorant': { pattern: '^.{3,16}#[A-Za-z0-9]{3,5}$', example: 'namakamu#1234' },
  'blood-strike': { pattern: '^\\d{9,11}$', example: '123456789' },
  'ragnarok-m': { pattern: '^\\d{5,12}$', example: '123456789' },
  'arena-of-valor': { pattern: '^\\d{9,11}$', example: '123456789' },
  'call-of-duty-mobile': { pattern: '^\\d{5,12}$', example: '123456789' },
  'zenless-zone-zero': { pattern: '^\\d{9,10}$', example: '1300123456 (Server Asia)' },
};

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
// Produk yang diubah admin (upsertProduct) dibaca dari memProducts dulu,
// supaya perubahan harga admin berlaku juga untuk checkout mode simulasi.
function getDemoProductById(productId) {
  const edited = memProducts.find((p) => p.id === productId);
  if (edited) {
    return {
      id: edited.id, game_id: edited.game_id, game_slug: edited.game_slug,
      game_name: edited.game_name, name: edited.name, sell_price: edited.sell_price,
      price: edited.price, digiflazz_sku: edited.digiflazz_sku, is_active: edited.is_active,
      needs_server: (memGames.find((g) => g.id === edited.game_id) || {}).needs_server || false,
    };
  }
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
  const edited = memGames.find((x) => x.slug === slug);
  if (edited) return { id: edited.id, slug: edited.slug, name: edited.name, is_active: edited.is_active, needs_server: edited.needs_server, user_id_pattern: edited.user_id_pattern || '', user_id_example: edited.user_id_example || '', server_pattern: edited.server_pattern || '' };
  const g = DEMO_GAMES.find((x) => x.slug === slug);
  const p = USER_ID_PATTERNS[slug] || {};
  return g ? { id: 'demo-' + g.slug, slug: g.slug, name: g.name, is_active: true, needs_server: g.needs_server, user_id_pattern: p.pattern || '', user_id_example: p.example || '', server_pattern: p.server_pattern || '' } : null;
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

// --- Data admin in-memory (mode simulasi) ---
// Cerminan DEMO_GAMES di atas, dalam bentuk skema PRD Bab 9.1 (games +
// products). Di Supabase, fungsi di bawah memakai tabel yang sama.
const memGames = DEMO_GAMES.map((g, gi) => ({
  id: 'demo-' + g.slug,
  slug: g.slug,
  name: g.name,
  publisher: g.name === 'Mobile Legends' ? 'Moonton' : '',
  logo_url: null,
  user_id_label: 'User ID',
  user_id_pattern: (USER_ID_PATTERNS[g.slug] || {}).pattern || '',
  user_id_example: (USER_ID_PATTERNS[g.slug] || {}).example || '',
  server_pattern: (USER_ID_PATTERNS[g.slug] || {}).server_pattern || '',
  user_id_help: '',
  needs_server: g.needs_server,
  server_options: null,
  is_popular: gi < 6,
  is_active: true,
  sort_order: gi + 1,
  created_at: new Date().toISOString(),
  updated_at: new Date().toISOString(),
}));
const memProducts = [];
DEMO_GAMES.forEach((g) => {
  g.nominals.forEach((n, i) => {
    memProducts.push({
      id: g.slug + '-' + i,
      game_id: 'demo-' + g.slug,
      game_slug: g.slug,
      game_name: g.name,
      digiflazz_sku: n.sku,
      name: n.name,
      price: n.price, // harga modal contoh (price list Digiflazz belum ada)
      sell_price: n.price,
      is_active: true,
      sort_order: i + 1,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    });
  });
});
const memAudit = []; // array audit_logs (skema PRD Bab 9.1)
const memSettings = { low_balance_threshold: '100000' }; // Rp, ADMIN-8

function toIso(v) {
  if (!v) return null;
  const d = v instanceof Date ? v : new Date(v);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

// Bentuk order admin: gabungkan kolom skema + nama game/produk (dipakai
// tabel admin; di Supabase diambil lewat join products/games).
function adminOrderView(order) {
  if (!order) return null;
  return Object.assign({}, order, {
    id: order.id,
    invoice_number: order.invoice_number,
    game_name: order.game_name || null,
    product_name: order.product_name || null,
    cost_price: order.cost_price != null ? order.cost_price : null,
  });
}

// Daftar order + filter (ADMIN-4). filter: {status, game, from, to, q}.
// Urutan terbaru di atas. Di Supabase memakai filter REST yang sama.
async function listOrders(filter) {
  const f = filter || {};
  if (isSupabaseConfigured()) {
    let q = 'orders?select=*,products(name,sell_price,price,digiflazz_sku,games(name,slug))&order=created_at.desc';
    if (f.status) q += '&status=eq.' + encodeURIComponent(f.status);
    if (f.from) q += '&created_at=gte.' + encodeURIComponent(toIso(f.from) || f.from);
    if (f.to) q += '&created_at=lte.' + encodeURIComponent(toIso(f.to) || f.to);
    if (f.q) q += '&invoice_number=ilike.*' + encodeURIComponent(f.q) + '*';
    const rows = await sb(q);
    return (rows || []).map((row) => {
      if (row.products) {
        row.product_name = row.products.name;
        row.cost_price = row.products.price;
        row.digiflazz_sku = row.digiflazz_sku || row.products.digiflazz_sku;
        if (row.products.games) {
          row.game_name = row.products.games.name;
          row.game_slug = row.products.games.slug;
        }
      }
      if (f.game && row.game_slug !== f.game) return null;
      return adminOrderView(row);
    }).filter(Boolean);
  }
  let list = Array.from(memOrders.values());
  if (f.status) list = list.filter((o) => o.status === f.status);
  if (f.game) list = list.filter((o) => (o.game_slug || o.gameSlug) === f.game);
  if (f.from) list = list.filter((o) => new Date(o.created_at).getTime() >= new Date(f.from).getTime());
  if (f.to) list = list.filter((o) => new Date(o.created_at).getTime() <= new Date(f.to).getTime());
  if (f.q) {
    const needle = String(f.q).toLowerCase();
    list = list.filter((o) => String(o.invoice_number || '').toLowerCase().indexOf(needle) !== -1);
  }
  list.sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
  return list.map((o) => adminOrderView(Object.assign({}, o, {
    game_slug: o.game_slug || o.gameSlug,
    game_name: o.game_name || o.gameName,
    product_name: o.product_name || o.productName,
    user_id_game: o.user_id_game || o.userId,
    wa_number: o.wa_number || o.wa,
    payment_method: o.payment_method || o.method,
    digiflazz_trx_id: o.digiflazz_trx_id || o.digiflazzTrxId || null,
    digiflazz_message: o.digiflazz_message || o.digiflazzMessage || null,
  })));
}

// Ambil satu order berdasarkan id ATAU nomor invoice (ADMIN-5).
async function getOrderById(id) {
  if (!id) return null;
  if (isSupabaseConfigured()) {
    let row = null;
    const byId = await sb('orders?id=eq.' + encodeURIComponent(id) + '&select=*,products(name,sell_price,price,digiflazz_sku,games(name,slug))');
    row = (byId && byId[0]) || null;
    if (!row) row = await getOrderByInvoice(id);
    if (!row) return null;
    return adminOrderView(row);
  }
  for (const o of memOrders.values()) {
    if (o.id === id || o.invoice_number === id) {
      return adminOrderView(Object.assign({}, o, {
        game_slug: o.game_slug || o.gameSlug,
        game_name: o.game_name || o.gameName,
        product_name: o.product_name || o.productName,
        user_id_game: o.user_id_game || o.userId,
        wa_number: o.wa_number || o.wa,
        payment_method: o.payment_method || o.method,
        digiflazz_trx_id: o.digiflazz_trx_id || o.digiflazzTrxId || null,
        digiflazz_message: o.digiflazz_message || o.digiflazzMessage || null,
      }));
    }
  }
  return null;
}

// Perbarui order berdasarkan id ATAU nomor invoice.
async function updateOrderById(id, patch) {
  const order = await getOrderById(id);
  if (!order) throw new Error('Order tidak ditemukan: ' + id);
  return updateOrder(order.invoice_number, patch);
}

// Daftar game (admin: semua, termasuk nonaktif).
async function listGames() {
  if (isSupabaseConfigured()) {
    return sb('games?select=*&order=sort_order.asc&order=name.asc');
  }
  return memGames.slice().sort((a, b) => (a.sort_order - b.sort_order) || a.name.localeCompare(b.name));
}

// Daftar produk (admin: semua, termasuk nonaktif). filter: {game_id}.
async function listProducts(filter) {
  const f = filter || {};
  if (isSupabaseConfigured()) {
    let q = 'products?select=*,games(slug,name)&order=sort_order.asc&order=name.asc';
    if (f.game_id) q += '&game_id=eq.' + encodeURIComponent(f.game_id);
    const rows = await sb(q);
    return (rows || []).map((r) => {
      if (r.games) { r.game_slug = r.games.slug; r.game_name = r.games.name; }
      return r;
    });
  }
  let list = memProducts.slice();
  if (f.game_id) list = list.filter((p) => p.game_id === f.game_id);
  list.sort((a, b) => (a.game_slug || '').localeCompare(b.game_slug || '') || (a.sort_order - b.sort_order));
  return list;
}

// Buat/ubah game. Mengembalikan game yang disimpan.
async function upsertGame(game) {
  const now = new Date().toISOString();
  if (isSupabaseConfigured()) {
    const payload = {
      slug: game.slug, name: game.name, publisher: game.publisher || null,
      logo_url: game.logo_url || null, user_id_label: game.user_id_label || 'User ID',
      user_id_pattern: game.user_id_pattern || '', user_id_example: game.user_id_example || null,
      user_id_help: game.user_id_help || null, needs_server: !!game.needs_server,
      server_options: game.server_options || null, is_popular: !!game.is_popular,
      is_active: game.is_active !== false, sort_order: Number(game.sort_order) || 0,
      updated_at: now,
    };
    if (game.id) {
      const rows = await sb('games?id=eq.' + encodeURIComponent(game.id), { method: 'PATCH', body: JSON.stringify(payload) });
      return (rows && rows[0]) || payload;
    }
    const rows = await sb('games', { method: 'POST', body: JSON.stringify(payload) });
    return (rows && rows[0]) || payload;
  }
  if (game.id) {
    const i = memGames.findIndex((g) => g.id === game.id);
    if (i < 0) throw new Error('Game tidak ditemukan: ' + game.id);
    memGames[i] = Object.assign({}, memGames[i], game, { updated_at: now });
    return memGames[i];
  }
  if (memGames.some((g) => g.slug === game.slug)) throw new Error('Slug game sudah dipakai: ' + game.slug);
  const created = Object.assign({
    id: 'demo-' + game.slug + '-' + Date.now().toString(36),
    is_popular: false, is_active: true, sort_order: memGames.length + 1,
    created_at: now, updated_at: now,
  }, game);
  memGames.push(created);
  return created;
}

// Buat/ubah produk. Validasi harga + SKU aktif dilakukan di handler;
// di sini hanya menyimpan. Mengembalikan produk yang disimpan.
async function upsertProduct(product) {
  const now = new Date().toISOString();
  if (isSupabaseConfigured()) {
    const payload = {
      game_id: product.game_id, digiflazz_sku: product.digiflazz_sku || '',
      name: product.name, price: Number(product.price) || 0,
      sell_price: Number(product.sell_price), is_active: !!product.is_active,
      sort_order: Number(product.sort_order) || 0, updated_at: now,
    };
    if (product.id) {
      const rows = await sb('products?id=eq.' + encodeURIComponent(product.id), { method: 'PATCH', body: JSON.stringify(payload) });
      return (rows && rows[0]) || payload;
    }
    const rows = await sb('products', { method: 'POST', body: JSON.stringify(payload) });
    return (rows && rows[0]) || payload;
  }
  if (product.id) {
    const i = memProducts.findIndex((p) => p.id === product.id);
    if (i < 0) throw new Error('Produk tidak ditemukan: ' + product.id);
    memProducts[i] = Object.assign({}, memProducts[i], product, { updated_at: now });
    return memProducts[i];
  }
  const game = memGames.find((g) => g.id === product.game_id) || null;
  const created = Object.assign({
    id: 'demo-p-' + Date.now().toString(36),
    game_slug: game ? game.slug : '',
    game_name: game ? game.name : '',
    created_at: now, updated_at: now,
  }, product);
  memProducts.push(created);
  return created;
}

async function deleteGame(id) {
  if (isSupabaseConfigured()) {
    await sb('games?id=eq.' + encodeURIComponent(id), { method: 'DELETE' });
    return true;
  }
  const i = memGames.findIndex((g) => g.id === id);
  if (i < 0) throw new Error('Game tidak ditemukan: ' + id);
  memGames.splice(i, 1);
  return true;
}

async function deleteProduct(id) {
  if (isSupabaseConfigured()) {
    await sb('products?id=eq.' + encodeURIComponent(id), { method: 'DELETE' });
    return true;
  }
  const i = memProducts.findIndex((p) => p.id === id);
  if (i < 0) throw new Error('Produk tidak ditemukan: ' + id);
  memProducts.splice(i, 1);
  return true;
}

// Ambil pengaturan admin (admin_settings, PRD Bab 9.1). Mengembalikan string
// atau default bila belum ada.
async function getAdminSetting(key, fallback) {
  if (isSupabaseConfigured()) {
    const rows = await sb('admin_settings?key=eq.' + encodeURIComponent(key) + '&select=value');
    return (rows && rows[0] && rows[0].value) || fallback;
  }
  return key in memSettings ? memSettings[key] : fallback;
}

async function setAdminSetting(key, value) {
  if (isSupabaseConfigured()) {
    const rows = await sb('admin_settings?key=eq.' + encodeURIComponent(key) + '&select=key');
    if (rows && rows[0]) {
      await sb('admin_settings?key=eq.' + encodeURIComponent(key), { method: 'PATCH', body: JSON.stringify({ value: String(value), updated_at: new Date().toISOString() }) });
    } else {
      await sb('admin_settings', { method: 'POST', body: JSON.stringify({ key, value: String(value) }) });
    }
    return value;
  }
  memSettings[key] = String(value);
  return value;
}

// Catat audit log (audit_logs, PRD Bab 9.1). Bentuk diff_summary sama di
// kedua jalur. Tidak pernah melempar — kegagalan audit tidak boleh
// menggagalkan aksi admin.
async function logAudit(action, entityName, entityId, diff, actor) {
  const record = {
    id: 'audit-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6),
    actor_id: actor || null,
    action,
    entity_name: entityName,
    entity_id: String(entityId == null ? '' : entityId),
    diff_summary: diff || null,
    created_at: new Date().toISOString(),
  };
  try {
    if (isSupabaseConfigured()) {
      await sb('audit_logs', { method: 'POST', body: JSON.stringify(record) });
    } else {
      memAudit.push(record);
      if (memAudit.length > 500) memAudit.splice(0, memAudit.length - 500);
    }
  } catch (e) {
    // Audit gagal dicatat: jangan gagalkan aksi utama.
  }
  return record;
}

async function listAudit(limit) {
  if (isSupabaseConfigured()) {
    return sb('audit_logs?select=*&order=created_at.desc&limit=' + (Number(limit) || 50));
  }
  return memAudit.slice().reverse().slice(0, Number(limit) || 50);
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
  listOrders,
  getOrderById,
  updateOrderById,
  listGames,
  listProducts,
  upsertGame,
  upsertProduct,
  deleteGame,
  deleteProduct,
  getAdminSetting,
  setAdminSetting,
  logAudit,
  listAudit,
};
