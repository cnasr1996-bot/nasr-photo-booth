import { getStore } from "@netlify/blobs";

const STORE_NAME = "leekha";
const MAXNAME = 24;
const PIN_RE = /^[A-Za-z0-9_-]{1,24}$/;
const FIELDS = ["score", "queens", "tens"];

const entry = (name) => ({ name, score: 0, queens: 0, tens: 0 });
const DEFAULT = () => ({
  mode: "ffa",
  players: [entry("Player 1"), entry("Player 2"), entry("Player 3"), entry("Player 4")],
  teams: [entry("Team 1"), entry("Team 2")],
});

function store() {
  return getStore({ name: STORE_NAME, consistency: "strong" });
}
const keyFor = (pin) => `sess:${pin}`;
function cleanPin(raw) {
  const p = String(raw ?? "").trim();
  return PIN_RE.test(p) ? p : null;
}
const int = (n, def = 0) => (Number.isFinite(Number(n)) ? Math.trunc(Number(n)) : def);

function normalize(v) {
  const d = DEFAULT();
  if (!v || typeof v !== "object") return d;
  const fix = (arr, def) =>
    Array.isArray(arr) && arr.length === def.length
      ? arr.map((x, i) => ({
          name: String(x?.name ?? def[i].name).slice(0, MAXNAME) || def[i].name,
          score: int(x?.score),
          queens: Math.max(0, int(x?.queens)),
          tens: Math.max(0, int(x?.tens)),
        }))
      : def;
  return { mode: v.mode === "teams" ? "teams" : "ffa", players: fix(v.players, d.players), teams: fix(v.teams, d.teams) };
}

async function read(s, pin) {
  return normalize(await s.get(keyFor(pin), { type: "json" }));
}

export default async (req) => {
  const s = store();

  if (req.method === "GET") {
    const pin = cleanPin(new URL(req.url).searchParams.get("pin"));
    if (!pin) return Response.json({ error: "invalid pin" }, { status: 400 });
    return Response.json({ pin, ...(await read(s, pin)) });
  }

  if (req.method === "POST") {
    let body = {};
    try { body = await req.json(); } catch {}
    const pin = cleanPin(body.pin);
    if (!pin) return Response.json({ error: "invalid pin" }, { status: 400 });

    const st = await read(s, pin);
    const list = body.target === "team" ? st.teams : st.players;
    const i = Number.isInteger(body.index) ? body.index : -1;

    switch (body.op) {
      case "inc": {
        const field = FIELDS.includes(body.field) ? body.field : "score";
        const delta = int(body.delta);
        if (list[i]) {
          list[i][field] += delta;
          if (field !== "score") list[i][field] = Math.max(0, list[i][field]);
        }
        break;
      }
      case "rename": {
        const name = String(body.name || "").slice(0, MAXNAME).trim();
        if (list[i] && name) list[i].name = name;
        break;
      }
      case "mode":
        st.mode = body.mode === "teams" ? "teams" : "ffa";
        break;
      case "reset":
        (st.mode === "teams" ? st.teams : st.players).forEach((x) => { x.score = 0; x.queens = 0; x.tens = 0; });
        break;
      case "resetAll":
        [...st.players, ...st.teams].forEach((x) => { x.score = 0; x.queens = 0; x.tens = 0; });
        break;
      case "touch":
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
