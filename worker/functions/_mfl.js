// Shared MyFantasyLeague helpers for the Cloudflare Worker (worker/index.js).
// Set MFL_HOST (e.g. www43.myfantasyleague.com), MFL_LEAGUE_ID and MFL_YEAR in the Worker
// Settings → Environment variables. Every call here is made WITHOUT a login, so MFL keeps
// lineups hidden until lock — exactly what every player sees.
const UA = "ThePlayoffChallenge/1.0 (play@theplayoffchallenge.com)";
export const asList = (x) => (x == null ? [] : Array.isArray(x) ? x : [x]);

export async function mfl(env, type, params = {}, ttl = 60) {
  const q = new URLSearchParams({ TYPE: type, JSON: "1", ...params });
  // league-wide data (players, NFL schedule, injuries) is only served by api.myfantasyleague.com
  const global = ["players", "nflSchedule", "injuries"].includes(type);
  if (!global) q.set("L", env.MFL_LEAGUE_ID);
  const host = global ? "api.myfantasyleague.com" : (env.MFL_HOST || "api.myfantasyleague.com");
  const url = `https://${host}/${env.MFL_YEAR || "2026"}/export?${q}`;
  const r = await fetch(url, { headers: { "User-Agent": UA }, cf: { cacheTtl: ttl, cacheEverything: true } });
  if (!r.ok) throw new Error(`MFL ${type} ${r.status}`);
  return r.json();
}

// name/position/team for every player, cached for 6 hours at the edge
export async function playerMap(env) {
  const d = await mfl(env, "players", { DETAILS: "1" }, 21600);
  const m = {};
  for (const p of asList(d.players && d.players.player)) {
    const [last, first] = (p.name || "").split(", ");
    const pos = p.position === "DEF" ? "Def" : p.position;   // team defense is "Def" (IDs 05xx); "TMDL" (02xx) is a different unit MFL rejects here
    m[p.id] = { id: p.id, name: first ? `${first} ${last}` : last, pos, team: p.team };
  }
  return m;
}

export function json(obj, maxAge = 30) {
  return new Response(JSON.stringify(obj), {
    headers: { "content-type": "application/json", "cache-control": `public, max-age=${maxAge}`, "access-control-allow-origin": "*" },
  });
}

// Cache a computed response at the edge for `seconds`
export async function cached(request, seconds, build) {
  const cache = caches.default;
  const key = new Request(new URL(request.url).toString(), { method: "GET" });
  const hit = await cache.match(key);
  if (hit) return hit;
  const res = json(await build(), seconds);
  await cache.put(key, res.clone());
  return res;
}
