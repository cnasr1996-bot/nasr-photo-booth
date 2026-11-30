import { getStore } from "@netlify/blobs";

const STORE_NAME = "leekha";
const KEY = "scoreboard";
const MAXNAME = 24;

const DEFAULT = () => ({
  mode: "ffa",
  players: [
    { name: "Player 1", score: 0 },
    { name: "Player 2", score: 0 },
    { name: "Player 3", score: 0 },
    { name: "Player 4", score: 0 },
  ],
  teams: [
    { name: "Team 1", score: 0 },
    { name: "Team 2", score: 0 },
  ],
});

function store() {
  return getStore({ name: STORE_NAME, consistency: "strong" });
}

function normalize(v) {
  const d = DEFAULT();
  if (!v || typeof v !== "object") return d;
  const fix = (arr, def) =>
    Array.isArray(arr) && arr.length === def.length
      ? arr.map((x, i) => ({
          name: String(x?.name ?? def[i].name).slice(0, MAXNAME) || def[i].name,
          score: Number.isFinite(Number(x?.score)) ? Math.trunc(Number(x.score)) : 0,
        }))
      : def;
  return {
    mode: v.mode === "teams" ? "teams" : "ffa",
    players: fix(v.players, d.players),
    teams: fix(v.teams, d.teams),
  };
}

async function read(s) {
  return normalize(await s.get(KEY, { type: "json" }));
}

export default async (req) => {
  const s = store();

  if (req.method === "GET") {
    return Response.json(await read(s));
  }

  if (req.method === "POST") {
    let body = {};
    try { body = await req.json(); } catch {}
    const st = await read(s);
    const list = body.target === "team" ? st.teams : st.players;
    const i = Number.isInteger(body.index) ? body.index : -1;

    switch (body.op) {
      case "inc": {
        const delta = Math.trunc(Number(body.delta) || 0);
        if (list[i]) list[i].score += delta;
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
      case "reset": // reset scores of the currently active mode
        (st.mode === "teams" ? st.teams : st.players).forEach((x) => (x.score = 0));
        break;
      case "resetAll":
        st.players.forEach((x) => (x.score = 0));
        st.teams.forEach((x) => (x.score = 0));
        break;
      default:
        return Response.json({ error: "unknown op" }, { status: 400 });
    }

    await s.setJSON(KEY, st);
    return Response.json(st);
  }

  return new Response("Method not allowed", { status: 405 });
};

export const config = {
  path: "/api/score",
  method: ["GET", "POST"],
};
