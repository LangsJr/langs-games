// lib/reports.js — Perhitungan laporan penjualan (LAPOR-1 s.d. LAPOR-4).
// Dipakai GET /api/admin/reports/summary dan .../export (CSV).
// Periode dibatasi maksimal 90 hari (PRD Bab 7.6).
'use strict';

const store = require('./store');

const MAX_DAYS = 90;

function parseRange(from, to) {
  const now = new Date();
  const end = to ? new Date(to + 'T23:59:59.999') : now;
  let start = from ? new Date(from + 'T00:00:00.000') : new Date(end.getTime() - 6 * 24 * 60 * 60 * 1000);
  if (Number.isNaN(start.getTime())) start = new Date(end.getTime() - 6 * 24 * 60 * 60 * 1000);
  if (Number.isNaN(end.getTime())) throw new Error('Rentang tanggal tidak valid.');
  if (start > end) throw new Error('Tanggal awal tidak boleh setelah tanggal akhir.');
  const days = Math.floor((end.getTime() - start.getTime()) / (24 * 60 * 60 * 1000)) + 1;
  if (days > MAX_DAYS) throw new Error('Periode laporan maksimal 90 hari.');
  return { start, end, days };
}

function dayKey(ts) {
  const d = new Date(ts);
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}

// Hitung ringkasan dari daftar order (bentuk adminOrderView).
function computeSummary(orders, start, end) {
  const inRange = orders.filter((o) => {
    const t = new Date(o.created_at).getTime();
    return t >= start.getTime() && t <= end.getTime();
  });
  const success = inRange.filter((o) => o.status === 'success');
  const failed = inRange.filter((o) => o.status === 'failed');
  const revenue = success.reduce((s, o) => s + Number(o.amount || 0), 0);
  const cost = success.reduce((s, o) => s + Number(o.cost_price != null ? o.cost_price : o.amount || 0), 0);
  const profit = revenue - cost;

  const byGame = {};
  const byProduct = {};
  const byMethod = {};
  for (const o of success) {
    const g = o.game_name || o.game_slug || 'Lainnya';
    const p = o.product_name || 'Lainnya';
    const m = o.payment_method || 'QRIS';
    byGame[g] = byGame[g] || { game: g, orders: 0, revenue: 0 };
    byGame[g].orders++;
    byGame[g].revenue += Number(o.amount || 0);
    byProduct[p] = byProduct[p] || { product: p, game: g, orders: 0, revenue: 0 };
    byProduct[p].orders++;
    byProduct[p].revenue += Number(o.amount || 0);
    byMethod[m] = byMethod[m] || { method: m, orders: 0, revenue: 0 };
    byMethod[m].orders++;
    byMethod[m].revenue += Number(o.amount || 0);
  }
  const sortDesc = (a, b) => b.orders - a.orders || b.revenue - a.revenue;
  const perDay = {};
  const cursor = new Date(start.getFullYear(), start.getMonth(), start.getDate());
  const last = new Date(end.getFullYear(), end.getMonth(), end.getDate());
  while (cursor <= last) {
    perDay[dayKey(cursor.getTime())] = { date: dayKey(cursor.getTime()), orders: 0, revenue: 0 };
    cursor.setDate(cursor.getDate() + 1);
  }
  for (const o of success) {
    const k = dayKey(o.created_at);
    if (perDay[k]) { perDay[k].orders++; perDay[k].revenue += Number(o.amount || 0); }
  }
  return {
    from: dayKey(start.getTime()),
    to: dayKey(end.getTime()),
    total_orders: inRange.length,
    success_orders: success.length,
    failed_orders: failed.length,
    revenue,
    cost,
    profit,
    per_game: Object.values(byGame).sort(sortDesc),
    per_product: Object.values(byProduct).sort(sortDesc),
    per_method: Object.values(byMethod).sort(sortDesc),
    per_day: Object.values(perDay),
    failed_list: failed.map((o) => ({
      invoice: o.invoice_number,
      game: o.game_name || o.game_slug || '',
      product: o.product_name || '',
      amount: o.amount,
      reason: o.digiflazz_message || 'Alasan tidak tercatat.',
      created_at: o.created_at,
    })),
  };
}

async function buildReport(from, to) {
  const range = parseRange(from || '', to || '');
  const orders = await store.listOrders({});
  const summary = computeSummary(orders, range.start, range.end);
  return { range, summary, ordersInRange: orders.filter((o) => {
    const t = new Date(o.created_at).getTime();
    return t >= range.start.getTime() && t <= range.end.getTime();
  }) };
}

module.exports = { MAX_DAYS, parseRange, computeSummary, buildReport };
