// GET /api/calendar.ics → a subscribable calendar of every lineup lock.
// Lock times come from site/assets/config.js and are moved earlier automatically to the round's
// first NFL kickoff once MFL has the playoff schedule, so subscribed calendars stay correct.
import { mfl, asList } from "../_mfl.js";

const ics = (d) => new Date(d).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
const esc = (t) => String(t).replace(/([,;\\])/g, "\\$1").replace(/\n/g, "\\n");

export async function onRequestGet({ request, env }) {
  const cache = caches.default, key = new Request(new URL(request.url).origin + "/api/calendar.ics");
  const hit = await cache.match(key);
  if (hit) return hit;
  const cfg = await (await env.ASSETS.fetch(new Request(new URL(request.url).origin + "/assets/config.js"))).text();
  const season = (cfg.match(/season:\s*(\d{4})/) || [])[1] || "2026";
  const weeks = [...cfg.matchAll(/round:\s*"([^"]+)",\s*short:\s*"[^"]*",\s*mflWeek:\s*(\d+),\s*lock:\s*"([^"]+)"/g)]
    .map((m) => ({ round: m[1], w: m[2], lock: new Date(m[3]).getTime() }));
  for (const wk of weeks) {
    try {
      const s = await mfl(env, "nflSchedule", { W: wk.w }, 3600);
      const ks = asList(s.nflSchedule && s.nflSchedule.matchup).map((m) => Number(m.kickoff) * 1000).filter((k) => k > 0);
      if (ks.length) wk.lock = Math.min(wk.lock, ...ks);
    } catch (e) { /* keep the configured time */ }
  }
  const site = "https://theplayoffchallenge.com";
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//The Playoff Challenge//Lineup locks//EN", "CALSCALE:GREGORIAN", "METHOD:PUBLISH",
    "X-WR-CALNAME:Playoff Challenge lineup locks", "X-WR-TIMEZONE:America/New_York",
    "REFRESH-INTERVAL;VALUE=DURATION:PT12H", "X-PUBLISHED-TTL:PT12H"];
  const now = ics(Date.now());
  weeks.forEach((wk, i) => {
    const desc = (i === 0 ? "Registration closes and Wild Card lineups lock at kickoff.\n" : "") +
      `Set every team's ${wk.round} lineup before kickoff: ${site}/myteams`;
    lines.push("BEGIN:VEVENT", `UID:tpc-${season}-week${wk.w}@theplayoffchallenge.com`, `DTSTAMP:${now}`,
      `DTSTART:${ics(wk.lock)}`, "DURATION:PT15M",
      `SUMMARY:${esc(`Playoff Challenge: ${wk.round} lineups lock`)}`, `DESCRIPTION:${esc(desc)}`, `URL:${site}/myteams`,
      "BEGIN:VALARM", "ACTION:DISPLAY", "TRIGGER:-PT3H", `DESCRIPTION:${esc(`${wk.round} lineups lock in 3 hours`)}`, "END:VALARM",
      "BEGIN:VALARM", "ACTION:DISPLAY", "TRIGGER:-PT30M", `DESCRIPTION:${esc(`${wk.round} lineups lock in 30 minutes`)}`, "END:VALARM",
      "END:VEVENT");
  });
  lines.push("END:VCALENDAR");
  const res = new Response(lines.join("\r\n") + "\r\n", {
    headers: { "content-type": "text/calendar; charset=utf-8", "content-disposition": 'inline; filename="playoff-challenge-locks.ics"', "cache-control": "public, max-age=3600" },
  });
  await cache.put(key, res.clone());
  return res;
}
