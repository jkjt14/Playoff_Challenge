// GET /api/live?w=19  → live scores for every team this week, with each starter's points and
// time left. Fetched logged-out, so MFL shows nothing before the lock. Cached 30 seconds.
import { mfl, playerMap, asList, cached, json } from "../_mfl.js";

export async function onRequestGet({ request, env }) {
  const w = new URL(request.url).searchParams.get("w");
  if (!/^\d{1,2}$/.test(w || "")) return json({ error: "w required" }, 5);
  try {
    return await cached(request, 30, async () => {
      const [live, league, players] = await Promise.all([
        mfl(env, "liveScoring", { W: w, DETAILS: "1" }, 30),
        mfl(env, "league", {}, 3600),
        playerMap(env),
      ]);
      const names = {};
      for (const f of asList(league.league && league.league.franchises && league.league.franchises.franchise)) names[f.id] = f.name;
      const ls = live.liveScoring || {};
      let rows = asList(ls.franchise);
      for (const m of asList(ls.matchup)) rows = rows.concat(asList(m.franchise));
      const teams = rows.filter((f) => names[f.id] && !/^Franchise \d+$/.test(names[f.id])).map((f) => ({
        fid: f.id, name: names[f.id], score: Number(f.score) || 0,
        yetToPlay: Number(f.playersYetToPlay) || 0, playing: Number(f.playersCurrentlyPlaying) || 0,
        players: asList(f.players && f.players.player).filter((p) => p.status === "starter" || !p.status).map((p) => ({
          id: p.id, ...(players[p.id] || { name: p.id, pos: "", team: "" }), score: Number(p.score) || 0,
          left: Number(p.gameSecondsRemaining) || 0,
        })),
      }));
      teams.sort((a, b) => b.score - a.score);
      const out = { week: Number(w), updated: new Date().toISOString(), teams };
      if (!teams.length) out.check = { league: env.MFL_LEAGUE_ID || null, host: env.MFL_HOST || null, mflError: live.error || league.error || null,
        franchisesScored: rows.length, franchisesNamed: Object.keys(names).length };   // shown only when nothing matched, to spot a wrong league/host
      return out;
    });
  } catch (e) {
    return json({ error: String(e.message || e) }, 5);
  }
}
