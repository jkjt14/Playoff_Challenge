// Cloudflare Worker entry: runs /api/* and serves everything else from the site/ folder.
import { onRequestGet as pool } from "./functions/api/pool.js";
import { onRequestGet as live } from "./functions/api/live.js";
import { onRequestGet as calendar } from "./functions/api/calendar.js";

const routes = { "/api/pool": pool, "/api/live": live, "/api/calendar.ics": calendar };

export default {
  async fetch(request, env, ctx) {
    const { pathname } = new URL(request.url);
    const handler = routes[pathname];
    if (handler) {
      if (request.method !== "GET") return new Response("Method not allowed", { status: 405 });
      return handler({ request, env, ctx, waitUntil: (p) => ctx.waitUntil(p) });
    }
    if (pathname.startsWith("/api/")) return new Response("Not found", { status: 404 });
    return env.ASSETS.fetch(request);
  },
};
