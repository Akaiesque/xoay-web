/**
 * XOAY 2027 — Cloudflare Worker
 *
 * Static files in /public are served by Workers Static Assets.
 * This script only runs for /api/* (see run_worker_first in wrangler.jsonc).
 *
 *   GET  /api/signups[.csv]    Authorization: Bearer <ADMIN_TOKEN>  → exports past sign-ups
 *   GET  /api/health           → { ok: true }
 *
 * The sign-up form was removed from the site; /api/subscribe no longer exists.
 * The export stays so sign-ups already stored in KV can still be downloaded.
 */

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const { pathname } = url;

    try {
      if (pathname === "/api/health") return json({ ok: true });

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
