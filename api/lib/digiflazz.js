// lib/digiflazz.js — Client API Digiflazz (reseller top-up).
// Node 22 stdlib saja (crypto, https). Tanpa dependensi npm.
// Semua kredensial dibaca dari env (DIGIFLAZZ_USERNAME, DIGIFLAZZ_API_KEY),
// tidak pernah di-hardcode di file ini.
'use strict';

const crypto = require('crypto');
const https = require('https');

const BASE_URL = 'https://api.digiflazz.com/v1';
const TIMEOUT_MS = 8000; // PRD Bab 6.4 memakai 10 detik; 8 detik cukup untuk serverless.

// Tanda tangan Digiflazz: MD5(username + apiKey + refId).
function sign(username, apiKey, refId) {
  return crypto.createHash('md5').update(String(username) + String(apiKey) + String(refId)).digest('hex');
}

// Cek apakah kredensial Digiflazz tersedia di env.
function isConfigured() {
  return Boolean(process.env.DIGIFLAZZ_USERNAME && process.env.DIGIFLAZZ_API_KEY);
}

// POST JSON generik ke Digiflazz dengan timeout 8 detik.
// cmd: 'topup' | 'status' | 'price-list' | 'balance'.
// body: field tambahan (mis. buyer_sku_code, customer_no, ref_id).
// Mengembalikan hasil JSON apa adanya. Bila env kosong -> lempar error
// bertanda SIMULATION (bukan gagal diam-diam).
function request(username, apiKey, cmd, body) {
  if (!username || !apiKey) {
    const err = new Error('Digiflazz belum dikonfigurasi (DIGIFLAZZ_USERNAME / DIGIFLAZZ_API_KEY kosong). Pakai mode simulasi.');
    err.code = 'SIMULATION';
    throw err;
  }
  const refId = (body && body.ref_id) || ('BAL-' + Date.now());
  let path = '/transaction';
  if (cmd === 'price-list') path = '/price-list';
  else if (cmd === 'balance') path = '/cek-saldo';

  const payload = Object.assign({}, body, {
    username,
    sign: sign(username, apiKey, refId),
    cmd: cmd === 'topup' ? undefined : cmd, // top-up Digiflazz tidak memakai field cmd
  });
  if (payload.cmd === undefined) delete payload.cmd;
  if (!payload.ref_id) payload.ref_id = refId;

  return new Promise((resolve, reject) => {
    const data = JSON.stringify(payload);
    const req = https.request(BASE_URL + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) },
      timeout: TIMEOUT_MS,
    }, (res) => {
      let raw = '';
      res.on('data', (chunk) => { raw += chunk; });
      res.on('end', () => {
        try {
          resolve(JSON.parse(raw));
        } catch (e) {
          const err = new Error('Respons Digiflazz bukan JSON: ' + raw.slice(0, 200));
          err.code = 'BAD_RESPONSE';
          reject(err);
        }
      });
    });
    req.on('timeout', () => { req.destroy(new Error('Timeout memanggil Digiflazz (8 detik)')); });
    req.on('error', reject);
    req.write(data);
    req.end();
  });
}

// --- Mode simulasi (env kosong): hasil berlabel jelas, bukan transaksi asli ---

// Simulasi kirim top-up sukses.
function simulateTopup(sku, customerNo, refId) {
  return {
    simulated: true,
    message: 'Mode Simulasi — bukan transaksi asli. Top-up tidak benar-benar dikirim.',
    data: {
      ref_id: refId,
      customer_no: customerNo,
      buyer_sku_code: sku,
      status: 'Sukses',
      trx_id: 'SIM-' + String(refId).replace(/[^A-Za-z0-9]/g, '') + '-' + Date.now().toString(36).toUpperCase(),
      rc: '00',
      message: 'Transaksi sukses (simulasi).',
    },
  };
}

// Simulasi cek saldo: saldo contoh Rp1.000.000.
function simulateBalance() {
  return {
    simulated: true,
    message: 'Mode Simulasi — bukan saldo asli.',
    data: { deposit: 1000000, currency: 'IDR' },
  };
}

// Simulasi price list: daftar kecil contoh (harga modal contoh).
function simulatePriceList() {
  return {
    simulated: true,
    message: 'Mode Simulasi — bukan price list asli.',
    data: [
      { buyer_sku_code: 'ML86', product_name: 'Mobile Legends 86 Diamond', category: 'Games', brand: 'MOBILE LEGENDS', price: 19500, status: 'active' },
      { buyer_sku_code: 'FF50', product_name: 'Free Fire 50 Diamond', category: 'Games', brand: 'FREE FIRE', price: 6500, status: 'active' },
      { buyer_sku_code: 'PUBG60', product_name: 'PUBG Mobile 60 UC', category: 'Games', brand: 'PUBG MOBILE', price: 12500, status: 'active' },
      { buyer_sku_code: 'GEN60', product_name: 'Genshin Impact 60 Genesis Crystal', category: 'Games', brand: 'GENSHIN IMPACT', price: 13500, status: 'active' },
    ],
  };
}

module.exports = { sign, request, isConfigured, simulateTopup, simulateBalance, simulatePriceList };
