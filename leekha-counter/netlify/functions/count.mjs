import { getStore } from "@netlify/blobs";

const STORE_NAME = "leekha";
const KEY = "leekhas";

function store() {
  // Site-wide store, strong consistency so the number is correct right after a write.
  return getStore({ name: STORE_NAME, consistency: "strong" });
}

async function read(s) {
  const raw = await s.get(KEY, { type: "json" });
  return Number(raw) || 0;
}

export default async (req) => {
  const s = store();

  if (req.method === "GET") {
    return Response.json({ count: await read(s) });
  }

  if (req.method === "POST") {
    // Casual shared counter: read, +1, write. Last-write-wins is acceptable here;
    // the front end re-syncs every few seconds so everyone converges.
    const next = (await read(s)) + 1;
    await s.setJSON(KEY, next);
    return Response.json({ count: next });
  }

  return new Response("Method not allowed", { status: 405 });
};

export const config = {
  path: "/api/count",
  method: ["GET", "POST"],
};
