import { getStore } from "@netlify/blobs";

const STORE_NAME = "leekha";
const MAXNAME = 24;
const PIN_RE = /^[A-Za-z0-9_-]{1,24}$/;
const LOSE_AT = 101;

const entry = (name, members = ["", ""]) => ({
  name, members,                              // members: 2 player names (used in 2v2)
  total: 0,
  hearts: 0, queen: false, ten: false,       // current round
  cumHearts: 0, cumQueens: 0, cumTens: 0,     // whole-game tallies
});
const DEFAULT = () => ({
  mode: "ffa",
  round: 1,
  players: [entry("Player 1"), entry("Player 2"), entry("Player 3"), entry("Player 4")],
  teams: [entry("Team 1", ["Player 1", "Player 2"]), entry("Team 2", ["Player 3", "Player 4"])],
});

function store() { return getStore({ name: STORE_NAME, consistency: "strong" }); }
const keyFor = (pin) => `sess:${pin}`;
const cleanPin = (raw) => { const p = String(raw ?? "").trim(); return PIN_RE.test(p) ? p : null; };
const int = (n, d = 0) => (Number.isFinite(Number(n)) ? Math.trunc(Number(n)) : d);
const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));

function normalize(v) {
  const d = DEFAULT();
  if (!v || typeof v !== "object") return d;
  const fix = (arr, def) =>
    Array.isArray(arr) && arr.length === def.length
      ? arr.map((x, i) => ({
          name: String(x?.name ?? def[i].name).slice(0, MAXNAME) || def[i].name,
          members: Array.isArray(x?.members)
            ? [String(x.members[0] ?? "").slice(0, MAXNAME), String(x.members[1] ?? "").slice(0, MAXNAME)]
            : (def[i].members ? [...def[i].members] : ["", ""]),
          total: int(x?.total),
          hearts: clamp(int(x?.hearts), 0, 13),
          queen: !!x?.queen,
          ten: !!x?.ten,
          cumHearts: Math.max(0, int(x?.cumHearts)),
          cumQueens: Math.max(0, int(x?.cumQueens)),
          cumTens: Math.max(0, int(x?.cumTens)),
        }))
      : def;
  return {
    mode: v.mode === "teams" ? "teams" : "ffa",
    round: Math.max(1, int(v.round, 1)),
    players: fix(v.players, d.players),
    teams: fix(v.teams, d.teams),
  };
}

async function read(s, pin) { return normalize(await s.get(keyFor(pin), { type: "json" })); }

// points for one entry's current round; eating all 36 => 37
function roundPoints(e) {
  const p = e.hearts + (e.queen ? 13 : 0) + (e.ten ? 10 : 0);
  return p === 36 ? 37 : p;
}

export default async (req) => {
  const s = store();

  if (req.method === "GET") {
    const pin = cleanPin(new URL(req.url).searchParams.get("pin"));
    if (!pin) return Response.json({ error: "invalid pin" }, { status: 400 });
    return Response.json({ pin, loseAt: LOSE_AT, ...(await read(s, pin)) });
  }

  if (req.method === "POST") {
    let body = {};
    try { body = await req.json(); } catch {}
    const pin = cleanPin(body.pin);
    if (!pin) return Response.json({ error: "invalid pin" }, { status: 400 });

    const st = await read(s, pin);
    const active = st.mode === "teams" ? st.teams : st.players;
    const list = body.target === "team" ? st.teams : st.players;
    const i = Number.isInteger(body.index) ? body.index : -1;

    switch (body.op) {
      case "hearts": {
        if (list[i]) {
          const others = list.reduce((a, e, j) => a + (j === i ? 0 : e.hearts), 0);
          const max = 13 - others;
          list[i].hearts = clamp(list[i].hearts + int(body.delta), 0, max);
        }
        break;
      }
      case "card": { // assign Q♠ or 10♦ to this entry (single owner); tapping owner clears it
        const field = body.card === "ten" ? "ten" : "queen";
        if (list[i]) {
          const was = list[i][field];
          list.forEach((e) => (e[field] = false));
          list[i][field] = !was;
        }
        break;
      }
      case "adjust": // manual correction to a banked total
        if (list[i]) list[i].total += int(body.delta);
        break;
      case "rename": {
        const name = String(body.name || "").slice(0, MAXNAME).trim();
        if (list[i] && name) list[i].name = name;
        break;
      }
      case "member": { // set one of a team's two player names
        const slot = body.slot === 1 ? 1 : 0;
        const nm = String(body.name || "").slice(0, MAXNAME).trim();
        if (list[i]) { if (!Array.isArray(list[i].members)) list[i].members = ["", ""]; list[i].members[slot] = nm; }
        break;
      }
      case "mode":
        st.mode = body.mode === "teams" ? "teams" : "ffa";
        break;
      case "endRound": {
        active.forEach((e) => {
          const pts = roundPoints(e);
          e.total += pts;
          e.cumHearts += e.hearts;
          e.cumQueens += e.queen ? 1 : 0;
          e.cumTens += e.ten ? 1 : 0;
          e.hearts = 0; e.queen = false; e.ten = false;
        });
        st.round += 1;
        break;
      }
      case "clearRound": // wipe current-round inputs without banking
        active.forEach((e) => { e.hearts = 0; e.queen = false; e.ten = false; });
        break;
      case "reset": // reset the active mode's game
        active.forEach((e) => { e.total = 0; e.hearts = 0; e.queen = false; e.ten = false; e.cumHearts = 0; e.cumQueens = 0; e.cumTens = 0; });
        st.round = 1;
        break;
      case "resetAll":
        [...st.players, ...st.teams].forEach((e) => { e.total = 0; e.hearts = 0; e.queen = false; e.ten = false; e.cumHearts = 0; e.cumQueens = 0; e.cumTens = 0; });
        st.round = 1;
        break;
      case "touch":
        break;
      default:
        return Response.json({ error: "unknown op" }, { status: 400 });
    }

    await s.setJSON(keyFor(pin), st);
    return Response.json({ pin, loseAt: LOSE_AT, ...st });
  }

  return new Response("Method not allowed", { status: 405 });
};

export const config = { path: "/api/score", method: ["GET", "POST"] };
