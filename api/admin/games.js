// api/admin/games.js — CRUD game (ADMIN-2).
//   GET    /api/admin/games            -> daftar semua game
//   POST   /api/admin/games            -> tambah game {slug, name, ...}
//   PUT    /api/admin/games?id=<id>    -> ubah game
//   DELETE /api/admin/games?id=<id>    -> hapus game (order lama tidak terhapus)
// Semua rute WAJIB sesi admin (requireAdmin) sebelum logika apa pun.
// Menghapus game tidak menghapus order lama; game yang dihapus / nonaktif
// tidak tampil di katalog pembeli.
'use strict';

const auth = require('../../lib/adminAuth');
const store = require('../../lib/store');
const http = require('../../lib/adminHttp');

const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

function validateGame(body) {
  const errors = {};
  const slug = typeof body.slug === 'string' ? body.slug.trim().toLowerCase() : '';
  const name = typeof body.name === 'string' ? body.name.trim() : '';
  if (!slug) errors.slug = 'Slug game wajib diisi.';
  else if (!SLUG_RE.test(slug)) errors.slug = 'Slug hanya huruf kecil, angka, dan strip.';
  if (!name) errors.name = 'Nama game wajib diisi.';
  return { errors, slug, name };
}

module.exports = async (req, res) => {
  try {
    if (!auth.requireAdmin(req, res)) return;

    if (req.method === 'GET') {
      const games = await store.listGames();
      return http.sendJson(res, 200, { games, count: games.length });
    }

    if (req.method === 'POST') {
      const body = http.readJsonBody(req);
      if (!body) return http.sendJson(res, 400, { error: 'Body JSON tidak valid.' });
      const v = validateGame(body);
      if (Object.keys(v.errors).length > 0) {
        return http.sendJson(res, 400, { error: 'Validasi gagal.', errors: v.errors });
      }
      const created = await store.upsertGame({
        slug: v.slug, name: v.name,
        publisher: typeof body.publisher === 'string' ? body.publisher.trim() : '',
        user_id_label: body.user_id_label || 'User ID',
        user_id_pattern: body.user_id_pattern || '',
        user_id_example: body.user_id_example || '',
        user_id_help: body.user_id_help || '',
        needs_server: !!body.needs_server,
        server_options: Array.isArray(body.server_options) ? body.server_options : null,
        is_popular: !!body.is_popular,
        is_active: body.is_active !== false,
        sort_order: Number(body.sort_order) || 0,
      });
      await store.logAudit('game.create', 'games', created.id, { slug: created.slug, name: created.name }, req.admin.email);
      return http.sendJson(res, 201, { game: created });
    }

    if (req.method === 'PUT') {
      const id = http.queryParam(req, 'id') || '';
      if (!id) return http.sendJson(res, 400, { error: 'Parameter id wajib diisi.' });
      const body = http.readJsonBody(req);
      if (!body) return http.sendJson(res, 400, { error: 'Body JSON tidak valid.' });
      const existing = (await store.listGames()).find((g) => g.id === id);
      if (!existing) return http.sendJson(res, 404, { error: 'Game tidak ditemukan.' });
      const patch = { id };
      if (typeof body.name === 'string' && body.name.trim()) patch.name = body.name.trim();
      if (typeof body.publisher === 'string') patch.publisher = body.publisher.trim();
      if (typeof body.user_id_label === 'string') patch.user_id_label = body.user_id_label;
      if (typeof body.user_id_pattern === 'string') patch.user_id_pattern = body.user_id_pattern;
      if (typeof body.user_id_example === 'string') patch.user_id_example = body.user_id_example;
      if (typeof body.user_id_help === 'string') patch.user_id_help = body.user_id_help;
      if (typeof body.needs_server === 'boolean') patch.needs_server = body.needs_server;
      if (Array.isArray(body.server_options)) patch.server_options = body.server_options;
      if (typeof body.is_popular === 'boolean') patch.is_popular = body.is_popular;
      if (typeof body.is_active === 'boolean') patch.is_active = body.is_active;
      if (body.sort_order != null) patch.sort_order = Number(body.sort_order) || 0;
      const updated = await store.upsertGame(patch);
      await store.logAudit('game.update', 'games', id, { changes: Object.keys(patch).filter((k) => k !== 'id') }, req.admin.email);
      return http.sendJson(res, 200, { game: updated });
    }

    if (req.method === 'DELETE') {
      const id = http.queryParam(req, 'id') || '';
      if (!id) return http.sendJson(res, 400, { error: 'Parameter id wajib diisi.' });
      const existing = (await store.listGames()).find((g) => g.id === id);
      if (!existing) return http.sendJson(res, 404, { error: 'Game tidak ditemukan.' });
      await store.deleteGame(id);
      await store.logAudit('game.delete', 'games', id, { slug: existing.slug, name: existing.name }, req.admin.email);
      return http.sendJson(res, 200, { ok: true });
    }

    res.setHeader('Allow', 'GET, POST, PUT, DELETE');
    return http.sendJson(res, 405, { error: 'Metode tidak diizinkan.' });
  } catch (err) {
    if (err && err.message && err.message.indexOf('Slug game sudah dipakai') === 0) {
      return http.sendJson(res, 400, { error: 'Validasi gagal.', errors: { slug: err.message } });
    }
    return http.sendJson(res, 500, { error: 'Terjadi kesalahan, coba lagi sebentar lagi.' });
  }
};
