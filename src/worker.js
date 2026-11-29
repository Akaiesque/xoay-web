/**
 * XOAY 2027 — Cloudflare Worker
 *
 * Static files in /public are served by Workers Static Assets.
 * This script only runs for /api/* (see run_worker_first in wrangler.jsonc).
 *
 *   POST /api/subscribe        { name, email, role }  → stores a sign-up in KV
 *   GET  /api/signups[.csv]    Authorization: Bearer <ADMIN_TOKEN>  → exports sign-ups
 *   GET  /api/health           → { ok: true }
 */

const ROLES = [
  "Người tham dự",
  "Thí sinh XOAY Battle",
  "Học viên Workshop",
  "Nhà tài trợ / Đối tác",
  "Truyền thông / Báo chí",
];
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const RATE_LIMIT = 5; // sign-ups per IP per 10 minutes
const RATE_WINDOW = 600; // seconds
// Other sites allowed to post sign-ups (the Webflow preview of this page).
const ALLOWED_ORIGINS = ["https://xoay-2027.webflow.io"];

function corsHeaders(request) {
  const origin = request.headers.get("origin");
  if (!ALLOWED_ORIGINS.includes(origin)) return null;
  return {
    "access-control-allow-origin": origin,
    "access-control-allow-methods": "POST, OPTIONS",
    "access-control-allow-headers": "content-type",
    "access-control-max-age": "86400",
    vary: "origin",
  };
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const { pathname } = url;

    try {
      if (pathname === "/api/health") return json({ ok: true });

      if (pathname === "/api/subscribe") {
        const cors = corsHeaders(request);
        if (request.method === "OPTIONS") return new Response(null, { status: cors ? 204 : 403, headers: cors || {} });
        if (request.method !== "POST") return json({ error: "Method not allowed" }, 405, { allow: "POST", ...(cors || {}) });
        const res = await subscribe(request, env);
        if (cors) for (const [k, v] of Object.entries(cors)) res.headers.set(k, v);
        return res;
      }

      if (pathname === "/api/signups" || pathname === "/api/signups.csv") {
        if (request.method !== "GET") return json({ error: "Method not allowed" }, 405, { allow: "GET" });
        return await exportSignups(request, env, pathname.endsWith(".csv") || url.searchParams.get("format") === "csv");
      }

      if (pathname.startsWith("/api/")) return json({ error: "Not found" }, 404);

      // Anything else falls through to the static site.
      return env.ASSETS.fetch(request);
    } catch (err) {
      console.error(err);
      return json({ error: "Lỗi máy chủ. Vui lòng thử lại sau." }, 500);
    }
  },
};

async function subscribe(request, env) {
  // Same-origin only: reject cross-site form posts.
  const origin = request.headers.get("origin");
  if (origin && origin !== new URL(request.url).origin && !ALLOWED_ORIGINS.includes(origin)) {
    return json({ error: "Forbidden" }, 403);
  }
  if (!(request.headers.get("content-type") || "").includes("application/json")) {
    return json({ error: "Unsupported content type" }, 415);
  }
  if (Number(request.headers.get("content-length") || 0) > 4096) {
    return json({ error: "Payload too large" }, 413);
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: "Dữ liệu không hợp lệ." }, 400);
  }

  // Honeypot: bots fill the hidden "website" field. Pretend success.
  if (body.website) return json({ ok: true });

  const name = String(body.name || "").trim().slice(0, 80);
  const email = String(body.email || "").trim().toLowerCase().slice(0, 254);
  const role = ROLES.includes(body.role) ? body.role : ROLES[0];

  if (!name) return json({ error: "Vui lòng nhập tên hoặc nickname." }, 400);
  if (!EMAIL_RE.test(email)) return json({ error: "Email chưa đúng định dạng." }, 400);

  // Simple per-IP rate limit.
  const ip = request.headers.get("cf-connecting-ip") || "unknown";
  const rlKey = `rl:${ip}`;
  const hits = Number((await env.SIGNUPS.get(rlKey)) || 0);
  if (hits >= RATE_LIMIT) {
    return json({ error: "Bạn gửi quá nhanh. Vui lòng thử lại sau ít phút." }, 429, { "retry-after": String(RATE_WINDOW) });
  }
  await env.SIGNUPS.put(rlKey, String(hits + 1), { expirationTtl: RATE_WINDOW });

  // One record per email; re-submitting updates name/role but keeps the first sign-up date.
  const key = `signup:${email}`;
  const existing = await env.SIGNUPS.get(key, "json");
  const now = new Date().toISOString();
  const record = {
    name,
    email,
    role,
    createdAt: existing?.createdAt || now,
    updatedAt: now,
    country: request.cf?.country || null,
    city: request.cf?.city || null,
  };
  // Metadata lets the export read everything from list() without one get() per key.
  await env.SIGNUPS.put(key, JSON.stringify(record), { metadata: record });

  return json({ ok: true, existing: Boolean(existing) }, existing ? 200 : 201);
}

async function exportSignups(request, env, asCsv) {
  const auth = request.headers.get("authorization") || "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7) : "";
  if (!env.ADMIN_TOKEN || !(await safeEqual(token, env.ADMIN_TOKEN))) {
    return json({ error: "Unauthorized" }, 401, { "www-authenticate": "Bearer" });
  }

  const rows = [];
  let cursor;
  do {
    const page = await env.SIGNUPS.list({ prefix: "signup:", cursor });
    for (const k of page.keys) {
      rows.push(k.metadata || (await env.SIGNUPS.get(k.name, "json")));
    }
    cursor = page.list_complete ? undefined : page.cursor;
  } while (cursor);
  rows.sort((a, b) => (a.createdAt < b.createdAt ? -1 : 1));

  if (!asCsv) return json({ count: rows.length, signups: rows });

  const cols = ["createdAt", "updatedAt", "name", "email", "role", "country", "city"];
  const esc = (v) => {
    let s = v == null ? "" : String(v);
    if (/^[=+\-@]/.test(s)) s = "'" + s; // block spreadsheet formula injection
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const csv = "﻿" + [cols.join(","), ...rows.map((r) => cols.map((c) => esc(r[c])).join(","))].join("\n");
  return new Response(csv, {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="xoay-2027-signups.csv"`,
      "cache-control": "no-store",
    },
  });
}

async function safeEqual(a, b) {
  const enc = new TextEncoder();
  const [ha, hb] = await Promise.all([
    crypto.subtle.digest("SHA-256", enc.encode(a)),
    crypto.subtle.digest("SHA-256", enc.encode(b)),
  ]);
  return crypto.subtle.timingSafeEqual(ha, hb);
}

function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers },
  });
}
