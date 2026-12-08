// lib/duitku.js — Client API Duitku (payment gateway QRIS + e-wallet).
// Node 22 stdlib saja (crypto, https). Tanpa dependensi npm.
// Kredensial hanya dibaca dari env (DUITKU_MERCHANT_CODE, DUITKU_API_KEY).
'use strict';

const crypto = require('crypto');
const https = require('https');
const simulation = require('./simulation');

const SANDBOX_URL = 'https://sandbox.duitku.com/webapi/api/merchant/v2/inquiry';
const PRODUCTION_URL = 'https://passport.duitku.com/webapi/api/merchant/v2/inquiry';
const TIMEOUT_MS = 8000;

// Tanda tangan checkout Duitku: MD5(merchantCode + merchantOrderId + amount + apiKey).
function signCheckout(merchantCode, merchantOrderId, amount, apiKey) {
  return crypto.createHash('md5')
    .update(String(merchantCode) + String(merchantOrderId) + String(amount) + String(apiKey))
    .digest('hex');
}

// Verifikasi signature callback Duitku: MD5(merchantCode + amount + merchantOrderId + apiKey)
// dibandingkan dengan body.signature secara timing-safe.
function verifyCallback(body, apiKey) {
  if (!body || !body.signature || !body.merchantCode || body.amount === undefined || !body.merchantOrderId) {
    return false;
  }
  const expected = crypto.createHash('md5')
    .update(String(body.merchantCode) + String(body.amount) + String(body.merchantOrderId) + String(apiKey))
    .digest('hex');
  const a = Buffer.from(String(body.signature));
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

// Cek apakah kredensial Duitku tersedia di env.
function isConfigured() {
  return Boolean(process.env.DUITKU_MERCHANT_CODE && process.env.DUITKU_API_KEY);
}

// Buat transaksi Duitku (inquiry). Mengembalikan hasil JSON Duitku apa adanya
// (paymentUrl, qrString, reference, statusCode, statusMessage).
// Bila env kosong -> kembalikan objek simulasi berlabel (bukan transaksi asli).
async function createTransaction(opts) {
  const {
    merchantCode, apiKey, amount, merchantOrderId,
    productDetails, phoneNumber, paymentMethod,
    returnUrl, callbackUrl, sandbox,
  } = opts;

  if (!merchantCode || !apiKey) {
    // Fail-closed: tanpa kredensial Duitku, transaksi simulasi hanya boleh
    // bila mode simulasi aktif. Di production tanpa flag simulasi, lempar
    // error agar checkout menandai order gagal secara jujur, bukan
    // mengembalikan QR palsu (lihat security/REPORT.md SEC-002).
    if (!simulation.isSimulationEnabled()) {
      throw new Error('Duitku belum dikonfigurasi (DUITKU_MERCHANT_CODE / DUITKU_API_KEY kosong) dan mode simulasi nonaktif.');
    }
    return {
      simulated: true,
      statusCode: '00',
      statusMessage: 'Mode Simulasi — bukan transaksi asli. Tidak ada tagihan Duitku yang dibuat.',
      qrString: 'SIMULATED-QRIS-' + String(merchantOrderId),
      paymentUrl: null,
      reference: 'SIM-REF-' + String(merchantOrderId),
      merchantOrderId: String(merchantOrderId),
      paymentMethod: paymentMethod || 'QRIS',
      amount: Number(amount),
    };
  }

  const signature = signCheckout(merchantCode, merchantOrderId, amount, apiKey);
  const form = new URLSearchParams({
    merchantCode: String(merchantCode),
    paymentAmount: String(amount),
    merchantOrderId: String(merchantOrderId),
    productDetails: String(productDetails || 'Top up game Langs Games'),
    phoneNumber: String(phoneNumber || ''),
    paymentMethod: String(paymentMethod || 'QRIS'),
    returnUrl: String(returnUrl || ''),
    callbackUrl: String(callbackUrl || ''),
    signature,
  });
  // emailAddress opsional; Duitku menerima tanpa email, jadi tidak dikirim.

  const url = sandbox ? SANDBOX_URL : PRODUCTION_URL;
  const data = form.toString();
  return new Promise((resolve, reject) => {
    const req = https.request(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'Content-Length': Buffer.byteLength(data) },
      timeout: TIMEOUT_MS,
    }, (res) => {
      let raw = '';
      res.on('data', (chunk) => { raw += chunk; });
      res.on('end', () => {
        try {
          resolve(JSON.parse(raw));
        } catch (e) {
          const err = new Error('Respons Duitku bukan JSON: ' + raw.slice(0, 200));
          err.code = 'BAD_RESPONSE';
          reject(err);
        }
      });
    });
    req.on('timeout', () => { req.destroy(new Error('Timeout memanggil Duitku (8 detik)')); });
    req.on('error', reject);
    req.write(data);
    req.end();
  });
}

module.exports = { signCheckout, verifyCallback, isConfigured, createTransaction };
