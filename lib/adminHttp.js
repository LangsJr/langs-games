// lib/adminHttp.js — Helper bersama handler admin (baca body + path).
'use strict';

function readJsonBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string' && req.body.trim()) {
    try { return JSON.parse(req.body); } catch (e) { return null; }
  }
  return null;
}

function sendJson(res, status, obj) {
  return res.status(status).json(obj);
}

// Segmen path setelah prefix handler, mis. /api/admin/orders/<id>/resend
// dengan prefix '/api/admin/orders' -> ['<id>', 'resend'].
// Juga membaca ?id= / ?action= bila dipanggil lewat query.
function pathSegments(req, prefix) {
  const url = String((req.url || '').split('?')[0]);
  const idx = url.indexOf(prefix);
  const rest = idx >= 0 ? url.slice(idx + prefix.length) : '';
  return rest.split('/').filter(Boolean).map((s) => decodeURIComponent(s));
}

function queryParam(req, name) {
  if (req.query && req.query[name] != null) return String(req.query[name]);
  try {
    const u = new URL(String(req.url || ''), 'http://localhost');
    return u.searchParams.get(name);
  } catch (e) {
    return null;
  }
}

module.exports = { readJsonBody, sendJson, pathSegments, queryParam };
