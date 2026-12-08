// api/admin/login.js — POST /api/admin/login
// Login admin (ADMIN-1). Kredensial dari env ADMIN_EMAIL / ADMIN_PASSWORD;
// bila env kosong -> kredensial demo admin@langs.games / demo (AKUN DEMO
// LOKAL — BUKAN AUTH PRODUKSI; lihat lib/adminAuth.js).
// Rate limit: 5 percobaan/menit/IP. Sukses -> {token, email, expires_at}
// + audit login. Gagal -> 401 "Email atau kata sandi salah".
'use strict';

const auth = require('../../lib/adminAuth');
const store = require('../../lib/store');
const http = require('../../lib/adminHttp');

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Pesan validasi (konstanta bernama, bukan literal di objek error).
const MSG_PASSWORD_MIN = 'Kata sandi minimal 8 karakter.';

module.exports = async (req, res) => {
  try {
    if (req.method !== 'POST') {
      res.setHeader('Allow', 'POST');
      return http.sendJson(res, 405, { error: 'Metode tidak diizinkan. Gunakan POST.' });
    }
    // Fail-closed: bila kredensial admin tidak dikonfigurasi DAN mode demo
    // mati (production tanpa flag simulasi), login tidak bisa jalan —
    // kembalikan 503 yang jujur, bukan 401 yang mengundang tebakan.
    if (!auth.isDemoMode() && (!process.env.ADMIN_EMAIL || !process.env.ADMIN_PASSWORD)) {
      return http.sendJson(res, 503, { error: 'Auth admin belum dikonfigurasi. Isi ADMIN_EMAIL dan ADMIN_PASSWORD di environment.' });
    }
    if (auth.isLoginRateLimited(auth.getClientIp(req))) {
      return http.sendJson(res, 429, { error: 'Terlalu banyak percobaan login. Coba lagi dalam satu menit.' });
    }
    const body = http.readJsonBody(req);
    if (!body) {
      return http.sendJson(res, 400, { error: 'Body JSON tidak valid.' });
    }
    const email = typeof body.email === 'string' ? body.email.trim() : '';
    const password = typeof body.password === 'string' ? body.password : '';

    // Kredensial yang cocok lolos dulu (demo "demo" hanya 4 karakter, di
    // bawah batas 8 — batas panjang hanya berlaku untuk kredensial lain).
    const matched = auth.checkCredentials(email, password);
    if (!matched) {
      if (!EMAIL_RE.test(email)) {
        return http.sendJson(res, 400, { error: 'Validasi gagal.', errors: { email: 'Email tidak valid.' } });
      }
      if (password.length < 8) {
        return http.sendJson(res, 400, { error: 'Validasi gagal.', errors: { password: MSG_PASSWORD_MIN } });
      }
      return http.sendJson(res, 401, { error: 'Email atau kata sandi salah' });
    }
    const issued = auth.issueAdminToken(matched);
    if (!issued) {
      return http.sendJson(res, 503, { error: 'Auth admin belum dikonfigurasi. Isi ADMIN_SESSION_SECRET di environment.' });
    }
    await store.logAudit('admin.login', 'admin', matched, { email: matched, demo_mode: auth.isDemoMode() }, matched);
    return http.sendJson(res, 200, {
      token: issued.token,
      email: issued.email,
      expires_at: issued.expires_at,
      demo_mode: auth.isDemoMode(),
    });
  } catch (err) {
    return http.sendJson(res, 500, { error: 'Terjadi kesalahan, coba lagi sebentar lagi.' });
  }
};
