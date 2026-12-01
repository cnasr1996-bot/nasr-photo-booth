import { getStore } from "@netlify/blobs";

// Leekha scoreboard session store.
// State: 4 seats (names), mode (teams: seats 0+2 vs 1+3, or solo), target score,
// the round being entered (cur), and the list of saved rounds. Totals = sum of round points.
const STORE_NAME = "leekha";
const MAXNAME = 24;
const PIN_RE = /^[A-Za-z0-9_-]{1,24}$/;
const TARGETS = [51, 101, 151];

const blankCur = () => ({ hearts: [0, 0, 0, 0], q: -1, t: -1, qd: false, td: false });
const DEFAULT = () => ({
  mode: "teams",
  target: 101,
  names: ["Player 1", "Player 2", "Player 3", "Player 4"],
  cur: blankCur(),
  rounds: [],
});

const int = (n, d = 0) => (Number.isFinite(Number(n)) ? Math.trunc(Number(n)) : d);
const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));
const seat = (n) => { const v = int(n, -1); return v >= 0 && v <= 3 ? v : -1; };
const cleanPin = (raw) => { const p = String(raw ?? "").trim(); return PIN_RE.test(p) ? p : null; };
const keyFor = (pin) => `sess:${pin}`;
const store = () => getStore({ name: STORE_NAME, consistency: "strong" });

// Validate one round's card assignment; null if impossible (more than 13 hearts).
function cleanCur(c) {
  const h = Array.isArray(c?.hearts) ? c.hearts.slice(0, 4).map((x) => clamp(int(x), 0, 13)) : [0, 0, 0, 0];
  while (h.length < 4) h.push(0);
  if (h.reduce((a, b) => a + b, 0) > 13) return null;
  return { hearts: h, q: seat(c?.q), t: seat(c?.t), qd: !!c?.qd, td: !!c?.td };
}

// ♥ = 1 each, Q♠ = 13 (26 doubled), 10♦ = 10 (20 doubled); eating everything = +1.
function points(c) {
  return [0, 1, 2, 3].map((i) => {
    let p = c.hearts[i];
    if (c.q === i) p += c.qd ? 26 : 13;
    if (c.t === i) p += c.td ? 20 : 10;
    if (c.hearts[i] === 13 && c.q === i && c.t === i) p += 1;
    return p;
  });
}

function normalize(v) {
  const d = DEFAULT();
  if (!v || typeof v !== "object") return d;
  const rawNames = Array.isArray(v.names) ? v.names : Array.isArray(v.players) ? v.players.map((p) => p?.name) : null;
  const names = [0, 1, 2, 3].map((i) => String(rawNames?.[i] ?? d.names[i]).slice(0, MAXNAME).trim() || d.names[i]);
  const mode = v.mode === "solo" || v.mode === "ffa" ? "solo" : "teams";
  const target = TARGETS.includes(int(v.target)) ? int(v.target) : 101;
  const cur = cleanCur(v.cur) || blankCur();
  const rounds = Array.isArray(v.rounds)
    ? v.rounds.map((r) => { const c = cleanCur(r); return c ? { ...c, pts: points(c) } : null; }).filter(Boolean).slice(-300)
    : [];
  return { mode, target, names, cur, rounds };
}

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

    switch (body.op) {
      case "cur": {
        const c = cleanCur(body.cur);
        if (!c) return Response.json({ error: "more than 13 hearts" }, { status: 400 });
        st.cur = c;
        break;
      }
      case "save": {
        const pts = points(st.cur);
        if (pts.every((p) => p === 0)) return Response.json({ error: "empty round" }, { status: 400 });
        st.rounds.push({ ...st.cur, pts });
        st.cur = blankCur();
        break;
      }
      case "undo":
        st.rounds.pop();
        break;
      case "setup": {
        if (Array.isArray(body.names)) {
          st.names = [0, 1, 2, 3].map((i) => String(body.names[i] ?? "").slice(0, MAXNAME).trim() || st.names[i]);
        }
        if (body.mode === "solo" || body.mode === "teams") st.mode = body.mode;
        if (TARGETS.includes(int(body.target))) st.target = int(body.target);
        break;
      }
      case "new":
        st.rounds = [];
        st.cur = blankCur();
        break;
      default:
        return Response.json({ error: "unknown op" }, { status: 400 });
    }

    await s.setJSON(keyFor(pin), st);
    return Response.json({ pin, ...st });
  }

  return new Response("Method not allowed", { status: 405 });
};

export const config = { path: "/api/score", method: ["GET", "POST"] };
