// lib/notify.js — Pemicu notifikasi email admin (PRD A11, OQ-7).
// Layanan pengirim email BELUM DIPILIH (OQ-7 tetap terbuka): tidak ada
// email yang benar-benar dikirim di sini. Fungsi ini HANYA mencatat ke
// audit_logs dengan aksi `notify.email_queued` (invoice + status + alasan)
// dan mengembalikan status konfigurasi, supaya dashboard admin bisa
// menampilkan "Email belum dikonfigurasi" dengan jujur.
// Bila suatu saat layanan email dipilih, pengiriman ditambahkan di fungsi
// ini saja; pemanggilnya tidak berubah.
'use strict';

const store = require('./store');

function isEmailConfigured() {
  // Layanan email belum dipilih; kunci layanan tidak ada.
  return Boolean(process.env.EMAIL_SERVICE_KEY && process.env.ADMIN_EMAIL);
}

// Catat pemicu notifikasi untuk order baru / order gagal.
// Tidak pernah melempar; kegagalan pencatatan tidak menggagalkan order.
async function queueEmailNotification(invoice, status, reason, actor) {
  const configured = isEmailConfigured();
  try {
    await store.logAudit('notify.email_queued', 'orders', invoice, {
      invoice,
      status,
      reason: reason || null,
      email_configured: configured,
      note: configured
        ? 'Notifikasi email dicatat (layanan email terkonfigurasi).'
        : 'Email belum dikonfigurasi — notifikasi hanya dicatat di audit log, tidak dikirim.',
    }, actor || null);
  } catch (e) {
    // Abaikan: notifikasi tidak boleh menggagalkan alur order.
  }
  return { queued: true, sent: false, email_configured: configured };
}

module.exports = { isEmailConfigured, queueEmailNotification };
