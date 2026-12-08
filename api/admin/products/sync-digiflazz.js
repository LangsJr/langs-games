// api/admin/products/sync-digiflazz.js — POST /api/admin/products/sync-digiflazz
// Sinkronisasi price list Digiflazz (ADMIN-7): impor produk baru + perbarui
// harga modal. Produk baru masuk sebagai NONAKTIF agar admin memeriksa
// harga jual dulu sebelum dijual. Produk yang sudah ada: harga modal
// diperbarui, harga jual TIDAK diubah. WAJIB sesi admin.
'use strict';

const auth = require('../../../lib/adminAuth');
const store = require('../../../lib/store');
const digiflazz = require('../../../lib/digiflazz');
const simulation = require('../../../lib/simulation');
const http = require('../../../lib/adminHttp');

module.exports = async (req, res) => {
  try {
    if (!auth.requireAdmin(req, res)) return;
    if (req.method !== 'POST') {
      res.setHeader('Allow', 'POST');
      return http.sendJson(res, 405, { error: 'Metode tidak diizinkan. Gunakan POST.' });
    }

    let priceList;
    // Fail-closed: tanpa kredensial Digiflazz, price list simulasi hanya
    // bila mode simulasi aktif.
    if (!digiflazz.isConfigured() && !simulation.isSimulationEnabled()) {
      return http.sendJson(res, 503, { error: 'Digiflazz belum dikonfigurasi (DIGIFLAZZ_USERNAME / DIGIFLAZZ_API_KEY kosong) dan mode simulasi nonaktif.' });
    }
    if (!digiflazz.isConfigured()) {
      priceList = digiflazz.simulatePriceList();
    } else {
      priceList = await digiflazz.request(
        process.env.DIGIFLAZZ_USERNAME, process.env.DIGIFLAZZ_API_KEY, 'price-list', {}
      );
    }
    const items = (priceList && priceList.data) || [];
    const existing = await store.listProducts({});
    const bySku = new Map(existing.map((p) => [String(p.digiflazz_sku || '').toUpperCase(), p]));
    const games = await store.listGames();
    const byBrand = new Map(games.map((g) => [g.name.toLowerCase(), g]));

    let created = 0;
    let updated = 0;
    const createdSkus = [];
    for (const item of items) {
      const sku = String(item.buyer_sku_code || '').trim();
      if (!sku) continue;
      const price = Number(item.price) || 0;
      const known = bySku.get(sku.toUpperCase());
      if (known) {
        if (Number(known.price) !== price) {
          await store.upsertProduct({ id: known.id, price });
          updated++;
        }
        continue;
      }
      // Produk baru: cari game dari brand; bila tidak ada, lewati (admin
      // menambahkan game-nya dulu di panel) dan laporkan sebagai dilewati.
      const brand = String(item.brand || '').toLowerCase();
      const game = byBrand.get(brand) || null;
      if (!game) continue;
      const name = String(item.product_name || sku).replace(new RegExp('^' + game.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*', 'i'), '').trim() || String(item.product_name || sku);
      await store.upsertProduct({
        game_id: game.id,
        digiflazz_sku: sku,
        name,
        price,
        sell_price: price, // harga jual awal = modal; admin WAJIB memeriksa sebelum mengaktifkan
        is_active: false, // NONAKTIF sampai admin memeriksa harga jual (ADMIN-7)
        sort_order: 0,
      });
      created++;
      createdSkus.push(sku);
    }
    await store.logAudit('product.sync_digiflazz', 'products', 'price-list', {
      created, updated, created_skus: createdSkus, simulated: !digiflazz.isConfigured(),
    }, req.admin.email);
    return http.sendJson(res, 200, {
      ok: true,
      created,
      updated,
      created_skus: createdSkus,
      simulated: !digiflazz.isConfigured(),
      message: 'Sinkronisasi selesai: ' + created + ' produk baru (nonaktif), ' + updated + ' harga modal diperbarui.',
    });
  } catch (err) {
    return http.sendJson(res, 500, { error: 'Terjadi kesalahan, coba lagi sebentar lagi.' });
  }
};
