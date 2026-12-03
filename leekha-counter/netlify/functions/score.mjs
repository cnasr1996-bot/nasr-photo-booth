import { getStore } from "@netlify/blobs";
import { normalize, applyOp, cleanPin } from "../../server/game.mjs";

// Netlify version of /api/score (the self-hosted server in server/ is the primary one).
const keyFor = (pin) => `sess:${pin}`;
const store = () => getStore({ name: "leekha", consistency: "strong" });

export default async (req) => {
  const s = store();
  if (req.method === "GET") {
    const pin = cleanPin(new URL(req.url).searchParams.get("pin"));
    if (!pin) return Response.json({ error: "invalid pin" }, { status: 400 });
    return Response.json({ pin, ...normalize(await s.get(keyFor(pin), { type: "json" })) });
  }
  if (req.method === "POST") {
    let body = {};
    try { body = await req.json(); } catch {}
    const pin = cleanPin(body.pin);
    if (!pin) return Response.json({ error: "invalid pin" }, { status: 400 });
    const st = normalize(await s.get(keyFor(pin), { type: "json" }));
    const err = applyOp(st, body);
    if (err) return Response.json({ error: err }, { status: 400 });
    await s.setJSON(keyFor(pin), st);
    return Response.json({ pin, ...st });
  }
  return new Response("Method not allowed", { status: 405 });
};

export const config = { path: "/api/score", method: ["GET", "POST"] };
