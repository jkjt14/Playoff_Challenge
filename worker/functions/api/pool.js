// GET /api/pool?w=19  → every player eligible to start this week, with opponent, kickoff,
// MFL projection and injury status. Cached 10 minutes.
import { mfl, playerMap, asList, cached, json } from "../_mfl.js";
const POS = new Set(["QB", "RB", "WR", "TE", "Def"]);

export async function onRequestGet({ request, env }) {
  const w = new URL(request.url).searchParams.get("w");
  if (!/^\d{1,2}$/.test(w || "")) return json({ error: "w required" }, 5);
  try {
    return await cached(request, 600, async () => {
      const [sched, players, proj, inj] = await Promise.all([
        mfl(env, "nflSchedule", { W: w }, 600),
        playerMap(env),
        mfl(env, "projectedScores", { W: w }, 600).catch(() => ({})),
        mfl(env, "injuries", { W: w }, 600).catch(() => ({})),
      ]);
      const games = {};
      for (const m of asList(sched.nflSchedule && sched.nflSchedule.matchup)) {
        const t = asList(m.team);
        if (t.length !== 2) continue;
        games[t[0].id] = { opp: t[1].id, home: t[0].isHome === "1", kickoff: Number(m.kickoff) * 1000 };
        games[t[1].id] = { opp: t[0].id, home: t[1].isHome === "1", kickoff: Number(m.kickoff) * 1000 };
      }
      const pj = {}; for (const s of asList(proj.projectedScores && proj.projectedScores.playerScore)) pj[s.id] = Number(s.score) || 0;
      const ij = {}; for (const s of asList(inj.injuries && inj.injuries.injury)) ij[s.id] = s.status;
      const out = Object.values(players)
        .filter((p) => POS.has(p.pos) && games[p.team])
        .map((p) => ({ ...p, opp: games[p.team].opp, home: games[p.team].home, kickoff: games[p.team].kickoff, proj: pj[p.id] ?? null, injury: ij[p.id] || null }))
        .sort((a, b) => (b.proj ?? -1) - (a.proj ?? -1));
      return { week: Number(w), updated: new Date().toISOString(), lock: Math.min(...Object.values(games).map((g) => g.kickoff)), players: out };
    });
  } catch (e) {
    return json({ error: String(e.message || e) }, 5);
  }
}
