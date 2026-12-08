// lib/adminAuth.js — Sesi admin (JALUR DEMO/PENGEMBANGAN).
// Token HMAC-SHA256 (Node crypto) atas `email|expiry`, masa berlaku 8 jam.
// Kredensial dibaca dari env ADMIN_EMAIL / ADMIN_PASSWORD. Bila env kosong,
// dipakai kredensial demo admin@langs.games / demo — INI AKUN DEMO LOKAL,
// BUKAN AUTH PRODUKSI, dan hanya aktif bila env kosong.
//
// PENTING: saat proyek Supabase sudah ada, auth produksi HARUS diganti ke
// Supabase Auth + peran admin (PRD ADMIN-1). Jalur HMAC ini adalah jalur
// demo/pengembangan dan TIDAK BOLEH dipakai di produksi tanpa
// ADMIN_SESSION_SECRET yang kuat + kredensial admin asli di env.
// Secret juga dibaca dari env ADMIN_SESSION_SECRET; bila kosong dipakai
// secret demo yang diberi label jelas di bawah — TAPI hanya bila mode
// simulasi aktif (lihat lib/simulation.js). Di production tanpa flag
// simulasi, kredensial demo MATI dan token tidak bisa diterbitkan atau
// diverifikasi (fail-closed; lihat security/REPORT.md SEC-003).
'use strict';

const crypto = require('crypto');
const simulation = require('./simulation');

const TOKEN_TTL_MS = 8 * 60 * 60 * 1000; // 8 jam (PRD Bab 10.2: sesi admin <= 24 jam)

// Kredensial demo lokal — BUKAN auth produksi. Ditampilkan di UI login
// dengan label jelas. Aktif hanya bila ADMIN_EMAIL / ADMIN_PASSWORD kosong.
const DEMO_ADMIN_EMAIL = 'admin@langs.games';
const DEMO_ADMIN_PASSWORD = 'demo';

// Secret demo — BUKAN secret produksi. Dipakai hanya bila
// ADMIN_SESSION_SECRET kosong (mode demo lokal). Di produksi wajib isi
// ADMIN_SESSION_SECRET dengan nilai acak yang panjang.
const DEMO_SESSION_SECRET = 'demo-only-secret-bukan-produksi';

function getSessionSecret() {
  if (process.env.ADMIN_SESSION_SECRET) return process.env.ADMIN_SESSION_SECRET;
  // Tanpa secret env, secret demo hanya berlaku bila mode simulasi aktif.
  // Bila simulasi mati (production), tidak ada secret -> token tidak bisa
  // diterbitkan atau diverifikasi (fail-closed).
  return isDemoMode() ? DEMO_SESSION_SECRET : null;
}

function isDemoMode() {
  // Kredensial demo hanya aktif bila env kosong DAN mode simulasi aktif.
  // Di production tanpa flag simulasi, env kosong berarti auth mati
  // (login mengembalikan 503), bukan demo terbuka.
  if (process.env.ADMIN_EMAIL && process.env.ADMIN_PASSWORD) return false;
  return simulation.isSimulationEnabled();
}

// Bandingkan dua string secara timing-safe (lewat hash SHA-256 agar
// panjang berbeda tetap bisa dibandingkan).
function timingSafeEqualStr(a, b) {
  const ha = crypto.createHash('sha256').update(String(a)).digest();
  const hb = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
}

// Apakah email+password cocok dengan kredensial admin yang berlaku
// (env bila ada, demo bila env kosong). Mengembalikan email bila cocok.
function checkCredentials(email, password) {
  if (!email || !password) return null;
  if (isDemoMode()) {
    if (email === DEMO_ADMIN_EMAIL && password === DEMO_ADMIN_PASSWORD) return email;
    return null;
  }
  if (timingSafeEqualStr(email, process.env.ADMIN_EMAIL || '') &&
      timingSafeEqualStr(password, process.env.ADMIN_PASSWORD || '')) return email;
  return null;
}

function b64url(buf) {
  return Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function signPayload(payload, secret) {
  return crypto.createHmac('sha256', secret).update(payload).digest('hex');
}

// Terbitkan token untuk email. Format token (base64url):
//   email|expiryEpochMs|hmacHex
// Mengembalikan null bila tidak ada secret sesi (fail-closed).
function issueAdminToken(email) {
  const secret = getSessionSecret();
  if (!secret) return null;
  const expiry = Date.now() + TOKEN_TTL_MS;
  const payload = email + '|' + expiry;
  const token = b64url(payload + '|' + signPayload(payload, secret));
  return { token, email, expires_at: new Date(expiry).toISOString() };
}

// Verifikasi token dari header Authorization: Bearer <token>.
// Mengembalikan { email } bila valid, null bila tidak.
function verifyAdminToken(req) {
  const secret = getSessionSecret();
  if (!secret) return null;
  try {
    const header = (req.headers && (req.headers.authorization || req.headers.Authorization)) || '';
    const m = String(header).match(/^Bearer\s+(.+)$/);
    if (!m) return null;
    const decoded = Buffer.from(m[1].replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
    const parts = decoded.split('|');
    if (parts.length !== 3) return null;
    const email = parts[0];
    const expiry = Number(parts[1]);
    const sig = parts[2];
    if (!email || !Number.isFinite(expiry) || expiry < Date.now()) return null;
    const payload = email + '|' + expiry;
    const expected = signPayload(payload, secret);
    const a = Buffer.from(sig, 'utf8');
    const b = Buffer.from(expected, 'utf8');
    if (a.length !== b.length) return null;
    if (!crypto.timingSafeEqual(a, b)) return null;
    return { email };
  } catch (e) {
    return null;
  }
}

// Middleware: tolak request tanpa sesi admin yang valid dengan 401.
// Mengembalikan true bila lolos, false bila sudah mengirim respons 401.
function requireAdmin(req, res) {
  const session = verifyAdminToken(req);
  if (!session) {
    res.status(401).json({ error: 'Login admin diperlukan.' });
    return false;
  }
  req.admin = session;
  return true;
}

// --- Rate limit login: 5 percobaan/menit/IP (in-memory) ---
const loginBuckets = new Map(); // ip -> [timestamp, ...]
function isLoginRateLimited(ip) {
  const now = Date.now();
  const list = (loginBuckets.get(ip) || []).filter((t) => now - t < 60 * 1000);
  if (list.length >= 5) return true;
  list.push(now);
  loginBuckets.set(ip, list);
  return false;
}

function getClientIp(req) {
  // Entri PERTAMA X-Forwarded-For adalah IP klien — BENAR di Vercel karena
  // Vercel menimpa (overwrite) header ini dan tidak meneruskan IP kiriman
  // luar ("we currently overwrite the X-Forwarded-For header and do not
  // forward external IPs ... to prevent IP spoofing", Vercel docs), jadi
  // tidak bisa dipalsukan di deployment ini. Bila hosting pindah ke proxy
  // yang HANYA menambahkan (append) tanpa menimpa, baca entri TERAKHIR
  // yang ditambahkan proxy tepercaya — lihat security/REPORT.md.
  const fwd = req.headers && req.headers['x-forwarded-for'];
  if (fwd) return String(fwd).split(',')[0].trim();
  return (req.socket && req.socket.remoteAddress) || 'unknown';
}

module.exports = {
  TOKEN_TTL_MS,
  DEMO_ADMIN_EMAIL,
  DEMO_ADMIN_PASSWORD,
  isDemoMode,
  checkCredentials,
  issueAdminToken,
  verifyAdminToken,
  requireAdmin,
  isLoginRateLimited,
  getClientIp,
};
