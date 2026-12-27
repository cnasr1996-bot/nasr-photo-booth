// Shared game logic for the scoreboard (Leekha + Chinese poker).
// Used by server/server.mjs (self-hosted) and netlify/functions/score.mjs.

export const MAXNAME = 24;
export const PIN_RE = /^[A-Za-z0-9_-]{1,24}$/;
export const TARGETS = [51, 101, 151];
export const GAMES = ["leekha", "chinese", "tarneeb"];

const blankCur = () => ({ hearts: [0, 0, 0, 0], q: -1, t: -1, qd: false, td: false });
const blankLeft = () => [0, 0, 0, 0];
const blankT = () => ({ bids: [0, 0, 0, 0], made: [null, null, null, null] });
export const DEFAULT = () => ({
  game: "leekha",
  mode: "teams",
  target: 101,
  names: ["Player 1", "Player 2", "Player 3", "Player 4"],
  cur: blankCur(),     // Leekha round being entered
  cleft: blankLeft(),  // Chinese poker round being entered: cards left per player
  tcur: blankT(),      // 400 (Tarneeb) round being entered: bid + made/failed per player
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

/* ---------- 400 (Tarneeb) ---------- */
// Points for a bid, given the player's score before the round. From 30 up, 5 and 6 pay face value.
const T_TABLE = { 2: 2, 3: 3, 4: 4, 5: 10, 6: 12, 7: 14, 8: 16, 9: 27 };
export const TARNEEB_WIN = 41;
export const tarneebValue = (bid, score) => (bid >= 10 ? 40 : score >= 30 && (bid === 5 || bid === 6) ? bid : T_TABLE[bid] || 0);
export const tarneebMinBid = (score) => (score >= 50 ? 5 : score >= 40 ? 4 : score >= 30 ? 3 : 2);
export const tarneebMinTotal = (highest) => (highest >= 50 ? 14 : highest >= 40 ? 13 : highest >= 30 ? 12 : 11);
function cleanT(c) {
  const bids = Array.isArray(c?.bids) ? c.bids.slice(0, 4).map((x) => clamp(int(x), 0, 13)) : [0, 0, 0, 0];
  while (bids.length < 4) bids.push(0);
  const made = [0, 1, 2, 3].map((i) => (c?.made?.[i] === true ? true : c?.made?.[i] === false ? false : null));
  return { bids, made };
}
// Recompute every round in order: a bid's value depends on the player's score going into that round.
function tarneebRounds(raw) {
  const tot = [0, 0, 0, 0];
  return raw.map((r) => {
    const c = cleanT(r);
    const pts = [0, 1, 2, 3].map((i) => { const v = tarneebValue(c.bids[i], tot[i]); return c.made[i] ? v : -v; });
    pts.forEach((p, i) => (tot[i] += p));
    return { ...c, pts };
  });
}
const totals = (rounds) => rounds.reduce((t, r) => t.map((x, i) => x + r.pts[i]), [0, 0, 0, 0]);
function tarneebCheck(st) {
  const tot = totals(st.rounds), c = st.tcur;
  for (let i = 0; i < 4; i++) {
    if (c.bids[i] < tarneebMinBid(tot[i])) return `${st.names[i]} must bid at least ${tarneebMinBid(tot[i])}`;
    if (c.made[i] === null) return `mark whether ${st.names[i]} made the bid`;
  }
  const need = tarneebMinTotal(Math.max(...tot));
  if (c.bids.reduce((a, b) => a + b, 0) < need) return `bids must total at least ${need} — redeal`;
  return null;
}

export function normalize(v) {
  const d = DEFAULT();
  if (!v || typeof v !== "object") return d;
  const game = GAMES.includes(v.game) ? v.game : "leekha";
  const names = [0, 1, 2, 3].map((i) => String(v.names?.[i] ?? d.names[i]).slice(0, MAXNAME).trim() || d.names[i]);
  const mode = v.mode === "solo" ? "solo" : "teams";
  const target = TARGETS.includes(int(v.target)) ? int(v.target) : 101;
  const cur = cleanCur(v.cur) || blankCur();
  const cleft = cleanLeft(v.cleft);
  const tcur = cleanT(v.tcur);
  const raw = Array.isArray(v.rounds) ? v.rounds.slice(-300) : [];
  const rounds = game === "tarneeb" ? tarneebRounds(raw.filter((r) => Array.isArray(r?.bids)))
    : game === "chinese"
    ? raw.filter((r) => Array.isArray(r?.left)).map((r) => { const left = cleanLeft(r.left); return { left, pts: chinesePoints(left) }; })
    : raw.filter((r) => Array.isArray(r?.hearts)).map((r) => { const c = cleanCur(r); return c ? { ...c, pts: leekhaPoints(c) } : null; }).filter(Boolean);
  return { game, mode, target, names, cur, cleft, tcur, rounds };
}

// Mutates st; returns an error string or null.
export function applyOp(st, body) {
  switch (body.op) {
    case "cur": { const c = cleanCur(body.cur); if (!c) return "more than 13 hearts"; st.cur = c; return null; }
    case "cleft": st.cleft = cleanLeft(body.left); return null;
    case "tcur": st.tcur = cleanT(body.tcur); return null;
    case "save": {
      if (st.game === "tarneeb") {
        const err = tarneebCheck(st);
        if (err) return err;
        st.rounds = tarneebRounds([...st.rounds, st.tcur]);
        st.tcur = blankT();
      } else if (st.game === "chinese") {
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
        st.game = body.game; st.rounds = []; st.cur = blankCur(); st.cleft = blankLeft(); st.tcur = blankT();
      }
      return null;
    case "new": st.rounds = []; st.cur = blankCur(); st.cleft = blankLeft(); st.tcur = blankT(); return null;
    default: return "unknown op";
  }
}
