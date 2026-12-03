// Shared game logic for the scoreboard (Leekha + Chinese poker).
// Used by server/server.mjs (self-hosted) and netlify/functions/score.mjs.

export const MAXNAME = 24;
export const PIN_RE = /^[A-Za-z0-9_-]{1,24}$/;
export const TARGETS = [51, 101, 151];
export const GAMES = ["leekha", "chinese"];

const blankCur = () => ({ hearts: [0, 0, 0, 0], q: -1, t: -1, qd: false, td: false });
const blankLeft = () => [0, 0, 0, 0];
export const DEFAULT = () => ({
  game: "leekha",
  mode: "teams",
  target: 101,
  names: ["Player 1", "Player 2", "Player 3", "Player 4"],
  cur: blankCur(),     // Leekha round being entered
  cleft: blankLeft(),  // Chinese poker round being entered: cards left per player
  rounds: [],
});

const int = (n, d = 0) => (Number.isFinite(Number(n)) ? Math.trunc(Number(n)) : d);
const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));
const seat = (n) => { const v = int(n, -1); return v >= 0 && v <= 3 ? v : -1; };
export const cleanPin = (raw) => { const p = String(raw ?? "").trim(); return PIN_RE.test(p) ? p : null; };

/* ---------- Leekha ---------- */
function cleanCur(c) {
  const h = Array.isArray(c?.hearts) ? c.hearts.slice(0, 4).map((x) => clamp(int(x), 0, 13)) : [0, 0, 0, 0];
  while (h.length < 4) h.push(0);
  if (h.reduce((a, b) => a + b, 0) > 13) return null;
  return { hearts: h, q: seat(c?.q), t: seat(c?.t), qd: !!c?.qd, td: !!c?.td };
}
// ♥ = 1 each, Q♠ = 13 (26 doubled), 10♦ = 10 (20 doubled); eating everything = +1.
export function leekhaPoints(c) {
  return [0, 1, 2, 3].map((i) => {
    let p = c.hearts[i];
    if (c.q === i) p += c.qd ? 26 : 13;
    if (c.t === i) p += c.td ? 20 : 10;
    if (c.hearts[i] === 13 && c.q === i && c.t === i) p += 1;
    return p;
  });
}

/* ---------- Chinese poker ---------- */
// cards left × multiplier: 1–4 ×1, 5–9 ×2, 10–12 ×3, 13 ×4. Whoever went out has 0.
export const chineseMult = (n) => (n >= 13 ? 4 : n >= 10 ? 3 : n >= 5 ? 2 : 1);
export const chinesePoints = (left) => left.map((n) => n * chineseMult(n));
function cleanLeft(a) {
  const l = Array.isArray(a) ? a.slice(0, 4).map((x) => clamp(int(x), 0, 13)) : blankLeft();
  while (l.length < 4) l.push(0);
  return l;
}

export function normalize(v) {
  const d = DEFAULT();
  if (!v || typeof v !== "object") return d;
  const game = v.game === "chinese" ? "chinese" : "leekha";
  const names = [0, 1, 2, 3].map((i) => String(v.names?.[i] ?? d.names[i]).slice(0, MAXNAME).trim() || d.names[i]);
  const mode = v.mode === "solo" ? "solo" : "teams";
  const target = TARGETS.includes(int(v.target)) ? int(v.target) : 101;
  const cur = cleanCur(v.cur) || blankCur();
  const cleft = cleanLeft(v.cleft);
  const raw = Array.isArray(v.rounds) ? v.rounds.slice(-300) : [];
  const rounds = game === "chinese"
    ? raw.filter((r) => Array.isArray(r?.left)).map((r) => { const left = cleanLeft(r.left); return { left, pts: chinesePoints(left) }; })
    : raw.filter((r) => !Array.isArray(r?.left)).map((r) => { const c = cleanCur(r); return c ? { ...c, pts: leekhaPoints(c) } : null; }).filter(Boolean);
  return { game, mode, target, names, cur, cleft, rounds };
}

// Mutates st; returns an error string or null.
export function applyOp(st, body) {
  switch (body.op) {
    case "cur": { const c = cleanCur(body.cur); if (!c) return "more than 13 hearts"; st.cur = c; return null; }
    case "cleft": st.cleft = cleanLeft(body.left); return null;
    case "save": {
      if (st.game === "chinese") {
        const pts = chinesePoints(st.cleft);
        if (pts.every((p) => p === 0)) return "empty round";
        st.rounds.push({ left: st.cleft, pts });
        st.cleft = blankLeft();
      } else {
        const pts = leekhaPoints(st.cur);
        if (pts.every((p) => p === 0)) return "empty round";
        st.rounds.push({ ...st.cur, pts });
        st.cur = blankCur();
      }
      return null;
    }
    case "undo": st.rounds.pop(); return null;
    case "setup":
      if (Array.isArray(body.names)) st.names = [0, 1, 2, 3].map((i) => String(body.names[i] ?? "").slice(0, MAXNAME).trim() || st.names[i]);
      if (body.mode === "solo" || body.mode === "teams") st.mode = body.mode;
      if (TARGETS.includes(int(body.target))) st.target = int(body.target);
      if (GAMES.includes(body.game) && body.game !== st.game) {
        st.game = body.game; st.rounds = []; st.cur = blankCur(); st.cleft = blankLeft();
      }
      return null;
    case "new": st.rounds = []; st.cur = blankCur(); st.cleft = blankLeft(); return null;
    default: return "unknown op";
  }
}
