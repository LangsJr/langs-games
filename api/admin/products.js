// api/admin/products.js — CRUD produk (ADMIN-3).
//   GET    /api/admin/products?game_id=  -> daftar semua produk
//   POST   /api/admin/products           -> tambah produk
//   PUT    /api/admin/products?id=<id>   -> ubah produk (harga, SKU, aktif)
//   DELETE /api/admin/products?id=<id>   -> hapus produk
// Semua rute WAJIB sesi admin (requireAdmin) sebelum logika apa pun.
// Aturan validasi (PRD Bab 7.5): harga jual wajib > 0, bila tidak -> 400
// "Harga jual harus lebih dari Rp0."; produk aktif wajib punya
// digiflazz_sku, bila kosong -> 400 "Isi kode SKU Digiflazz sebelum
// mengaktifkan produk.". Perubahan harga hanya berlaku untuk order baru
// (order lama menyimpan amount-nya sendiri).
'use strict';

const auth = require('../../lib/adminAuth');
const store = require('../../lib/store');
const http = require('../../lib/adminHttp');

function validateProduct(body, isUpdate) {
  const errors = {};
  const name = typeof body.name === 'string' ? body.name.trim() : '';
  const sku = typeof body.digiflazz_sku === 'string' ? body.digiflazz_sku.trim() : '';
  const sellPrice = body.sell_price != null ? Number(body.sell_price) : null;
  const isActive = body.is_active === true;
  if (!isUpdate && !name) errors.name = 'Nama produk wajib diisi.';
  if (sellPrice != null) {
    if (!Number.isInteger(sellPrice) || sellPrice <= 0) {
      errors.sell_price = 'Harga jual harus lebih dari Rp0.';
    }
  } else if (!isUpdate) {
    errors.sell_price = 'Harga jual harus lebih dari Rp0.';
  }
  if (isActive && !sku) {
    errors.digiflazz_sku = 'Isi kode SKU Digiflazz sebelum mengaktifkan produk.';
  }
  return { errors, name, sku, sellPrice, isActive };
}

module.exports = async (req, res) => {
  try {
    if (!auth.requireAdmin(req, res)) return;

    if (req.method === 'GET') {
      const products = await store.listProducts({ game_id: http.queryParam(req, 'game_id') || '' });
      return http.sendJson(res, 200, { products, count: products.length });
    }

    if (req.method === 'POST') {
      const body = http.readJsonBody(req);
      if (!body) return http.sendJson(res, 400, { error: 'Body JSON tidak valid.' });
      const v = validateProduct(body, false);
      if (!body.game_id) v.errors.game_id = 'Game wajib dipilih.';
      if (Object.keys(v.errors).length > 0) {
        return http.sendJson(res, 400, { error: 'Validasi gagal.', errors: v.errors });
      }
      const created = await store.upsertProduct({
        game_id: body.game_id,
        digiflazz_sku: v.sku,
        name: v.name,
        price: body.price != null ? Number(body.price) || 0 : 0,
        sell_price: v.sellPrice,
        is_active: v.isActive,
        sort_order: Number(body.sort_order) || 0,
      });
      await store.logAudit('product.create', 'products', created.id, { name: created.name, sell_price: created.sell_price }, req.admin.email);
      return http.sendJson(res, 201, { product: created });
    }

    if (req.method === 'PUT') {
      const id = http.queryParam(req, 'id') || '';
      if (!id) return http.sendJson(res, 400, { error: 'Parameter id wajib diisi.' });
      const body = http.readJsonBody(req);
      if (!body) return http.sendJson(res, 400, { error: 'Body JSON tidak valid.' });
      const existing = (await store.listProducts({})).find((p) => p.id === id);
      if (!existing) return http.sendJson(res, 404, { error: 'Produk tidak ditemukan.' });
      // Validasi memakai nilai hasil gabungan (aktif + SKU hasil akhir).
      const merged = Object.assign({}, existing, body, { id });
      const v = validateProduct(merged, true);
      if (Object.keys(v.errors).length > 0) {
        return http.sendJson(res, 400, { error: 'Validasi gagal.', errors: v.errors });
      }
      const patch = { id };
      if (typeof body.name === 'string' && body.name.trim()) patch.name = body.name.trim();
      if (typeof body.digiflazz_sku === 'string') patch.digiflazz_sku = body.digiflazz_sku.trim();
      if (body.price != null) patch.price = Number(body.price) || 0;
      if (body.sell_price != null) patch.sell_price = Number(body.sell_price);
      if (typeof body.is_active === 'boolean') patch.is_active = body.is_active;
      if (body.sort_order != null) patch.sort_order = Number(body.sort_order) || 0;
      if (typeof body.game_id === 'string' && body.game_id) patch.game_id = body.game_id;
      const before = { sell_price: existing.sell_price, is_active: existing.is_active };
      const updated = await store.upsertProduct(patch);
      const diff = { before, after: { sell_price: updated.sell_price, is_active: updated.is_active } };
      await store.logAudit(
        before.sell_price !== updated.sell_price ? 'product.price_update' : 'product.update',
        'products', id, diff, req.admin.email
      );
      return http.sendJson(res, 200, { product: updated });
    }

    if (req.method === 'DELETE') {
      const id = http.queryParam(req, 'id') || '';
      if (!id) return http.sendJson(res, 400, { error: 'Parameter id wajib diisi.' });
      const existing = (await store.listProducts({})).find((p) => p.id === id);
      if (!existing) return http.sendJson(res, 404, { error: 'Produk tidak ditemukan.' });
      await store.deleteProduct(id);
      await store.logAudit('product.delete', 'products', id, { name: existing.name }, req.admin.email);
      return http.sendJson(res, 200, { ok: true });
    }

    res.setHeader('Allow', 'GET, POST, PUT, DELETE');
    return http.sendJson(res, 405, { error: 'Metode tidak diizinkan.' });
  } catch (err) {
    return http.sendJson(res, 500, { error: 'Terjadi kesalahan, coba lagi sebentar lagi.' });
  }
};
