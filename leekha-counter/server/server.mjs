// Leekha scoreboard — self-hosted server. Zero dependencies, Node 18+.
// Serves ../public (or PUBLIC_DIR) and the /api/score endpoint; sessions are stored as JSON files.
//   PORT=3011 DATA_DIR=./data node server.mjs
import http from "node:http";
import fs from "node:fs/promises";
import { existsSync, createReadStream, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 3011);
const HOST = process.env.HOST || "127.0.0.1";
const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(HERE, "data"));
const PUBLIC_DIR = path.resolve(process.env.PUBLIC_DIR || [path.join(HERE, "public"), path.join(HERE, "..", "public")].find(existsSync));

import { DEFAULT, normalize, applyOp, cleanPin } from "./game.mjs";

/* ---------------- storage: one JSON file per PIN, writes serialized per PIN ---------------- */
const file = (pin) => path.join(DATA_DIR, `${pin}.json`);
async function load(pin) {
  try { return normalize(JSON.parse(await fs.readFile(file(pin), "utf8"))); } catch { return DEFAULT(); }
}
async function save(pin, st) {
  const tmp = `${file(pin)}.${process.pid}.${Date.now()}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(st));
  await fs.rename(tmp, file(pin)); // atomic replace
}
const locks = new Map();
function withLock(pin, fn) {
  const prev = locks.get(pin) || Promise.resolve();
  const next = prev.then(fn, fn);
  locks.set(pin, next.catch(() => {}));
  return next;
}

/* ---------------- http ---------------- */
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".png": "image/png", ".svg": "image/svg+xml", ".ico": "image/x-icon", ".webmanifest": "application/manifest+json" };
function json(res, status, obj) {
  res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
  res.end(JSON.stringify(obj));
}
async function readBody(req) {
  let size = 0; const chunks = [];
  for await (const c of req) { size += c.length; if (size > 32 * 1024) throw new Error("too large"); chunks.push(c); }
  return Buffer.concat(chunks).toString("utf8");
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, "http://localhost");

    if (url.pathname === "/api/score") {
      if (req.method === "GET") {
        const pin = cleanPin(url.searchParams.get("pin"));
        if (!pin) return json(res, 400, { error: "invalid pin" });
        return json(res, 200, { pin, ...(await load(pin)) });
      }
      if (req.method === "POST") {
        let body = {};
        try { body = JSON.parse(await readBody(req) || "{}"); } catch { return json(res, 400, { error: "bad request" }); }
        const pin = cleanPin(body.pin);
        if (!pin) return json(res, 400, { error: "invalid pin" });
        return await withLock(pin, async () => {
          const st = await load(pin);
          const err = applyOp(st, body);
          if (err) return json(res, 400, { error: err });
          await save(pin, st);
          return json(res, 200, { pin, ...st });
        });
      }
      res.writeHead(405); return res.end();
    }

    if (url.pathname === "/healthz") return json(res, 200, { ok: true });

    // static files
    let rel = decodeURIComponent(url.pathname);
    if (rel.endsWith("/")) rel += "index.html";
    const f = path.join(PUBLIC_DIR, path.normalize(rel).replace(/^(\.\.[/\\])+/, ""));
    if (!f.startsWith(PUBLIC_DIR) || !existsSync(f) || !statSync(f).isFile()) {
      // unknown paths fall back to the app
      res.writeHead(200, { "content-type": TYPES[".html"], "cache-control": "no-cache" });
      return createReadStream(path.join(PUBLIC_DIR, "index.html")).pipe(res);
    }
    res.writeHead(200, { "content-type": TYPES[path.extname(f)] || "application/octet-stream", "cache-control": path.extname(f) === ".html" ? "no-cache" : "public, max-age=3600" });
    createReadStream(f).pipe(res);
  } catch (e) {
    console.error(e);
    if (!res.headersSent) json(res, 500, { error: "server error" }); else res.end();
  }
});

await fs.mkdir(DATA_DIR, { recursive: true });
server.listen(PORT, HOST, () => console.log(`leekha listening on http://${HOST}:${PORT}  public=${PUBLIC_DIR}  data=${DATA_DIR}`));
