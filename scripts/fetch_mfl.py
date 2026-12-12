#!/usr/bin/env python3
"""
Pull Playoff Challenge data from MyFantasyLeague and write the JSON files the site reads:

  site/data/standings.json  – weekly + total scores, weekly high-score winners
  site/data/used.json       – every player each team has started (after lock only)
  site/data/myteams.json    – sha256(base email) -> that person's teams (no emails exposed)

Run by GitHub Actions on a schedule (see .github/workflows/mfl-data.yml).

Integrity rule: lineups/scores are fetched WITHOUT commissioner login, so MFL's own
"hidden until lock" rule applies. The commissioner login is used ONLY to read the
franchise email list for the My Teams lookup.

Env vars (GitHub secrets):
  MFL_LEAGUE_ID, MFL_YEAR (default 2026), MFL_USER, MFL_PASS (commissioner, for emails only)
"""
import re
import hashlib, json, os, sys, time, urllib.parse, urllib.request
from datetime import datetime, timezone
from http.cookiejar import CookieJar

LEAGUE = os.environ.get("MFL_LEAGUE_ID", "").strip()
if not LEAGUE:  # one source of truth: the league the site's worker uses (wrangler.jsonc "vars")
    try:
        _w = open(os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "wrangler.jsonc"), encoding="utf-8").read()
        LEAGUE = (re.search(r'"MFL_LEAGUE_ID"\s*:\s*"(\d+)"', _w) or [None, ""])[1]
    except OSError:
        pass
YEAR = os.environ.get("MFL_YEAR", "2026").strip()
USER, PASS = os.environ.get("MFL_USER", ""), os.environ.get("MFL_PASS", "")
OUT = os.path.join(os.path.dirname(__file__), "..", "site", "data")
UA = "ThePlayoffChallenge/1.0 (contact thepffl2002@gmail.com)"
ROUNDS = ["WC", "DIV", "CONF", "SB"]
ROUND_NAMES = ["Wild Card", "Divisional", "Conference", "Super Bowl"]


def opener(cookies=None):
    handlers = [urllib.request.HTTPCookieProcessor(cookies)] if cookies is not None else []
    o = urllib.request.build_opener(*handlers)
    o.addheaders = [("User-Agent", UA)]
    return o


def get(o, host, type_, **params):
    q = urllib.parse.urlencode({"TYPE": type_, "L": LEAGUE, "JSON": 1, **params})
    url = f"https://{host}/{YEAR}/export?{q}"
    for attempt in range(3):
        try:
            with o.open(url, timeout=30) as r:
                time.sleep(1)  # be polite to MFL's API
                return json.loads(r.read().decode("utf-8"))
        except Exception as e:  # noqa: BLE001
            if attempt == 2:
                raise
            time.sleep(3)


def as_list(x):
    if x is None:
        return []
    return x if isinstance(x, list) else [x]


def base_email(e):
    e = (e or "").strip().lower()
    if "@" not in e:
        return e
    u, d = e.split("@", 1)
    u = u.split("+")[0]
    if d in ("gmail.com", "googlemail.com"):
        u, d = u.replace(".", ""), "gmail.com"
    return f"{u}@{d}"


def find_host(o):
    """MFL serves each league from a numbered host (www46...). Discover it."""
    req = urllib.request.Request(f"https://api.myfantasyleague.com/{YEAR}/export?TYPE=league&L={LEAGUE}&JSON=1",
                                 headers={"User-Agent": UA})
    with urllib.request.urlopen(req, timeout=30) as r:
        return urllib.parse.urlparse(r.geturl()).netloc or "api.myfantasyleague.com"


def login_cookies():
    if not (USER and PASS):
        return None
    jar = CookieJar()
    o = opener(jar)
    q = urllib.parse.urlencode({"USERNAME": USER, "PASSWORD": PASS, "XML": 1})
    o.open(f"https://api.myfantasyleague.com/{YEAR}/login?{q}", timeout=30).read()
    return jar


def write(name, obj):
    path = os.path.join(OUT, name)
    new = json.dumps(obj, indent=1, sort_keys=True)
    old = open(path).read() if os.path.exists(path) else ""
    # ignore the timestamp when deciding whether anything changed (avoids needless deploys)
    strip = lambda s: "\n".join(l for l in s.splitlines() if '"updated"' not in l)
    if strip(new) != strip(old):
        open(path, "w").write(new)
        print("wrote", name)


def main():
    if not LEAGUE:
        print("MFL_LEAGUE_ID not set yet — nothing to do.")
        return
    pub = opener()
    host = find_host(pub)
    league = get(pub, host, "league")["league"]
    # skip MFL's unclaimed placeholder teams ("Franchise 40" …) — only real entries are listed
    franchises = {f["id"]: f for f in as_list(league["franchises"]["franchise"])
                  if not re.match(r"^Franchise \d+$", f.get("name", "").strip())}
    start, end = int(league.get("startWeek", 1)), int(league.get("endWeek", 4))
    weeks = list(range(start, end + 1))[:4]
    now = datetime.now(timezone.utc).isoformat()

    scores = {fid: [None] * 4 for fid in franchises}
    used = {fid: [] for fid in franchises}
    player_ids = set()
    for i, w in enumerate(weeks):
        try:
            wr = get(pub, host, "weeklyResults", W=w).get("weeklyResults", {})
        except Exception:
            continue
        rows = as_list(wr.get("franchise"))
        for m in as_list(wr.get("matchup")):  # in case the league is set up head-to-head
            rows += as_list(m.get("franchise"))
        for fr in rows:
            fid = fr.get("id")
            if fid not in franchises:
                continue
            try:
                scores[fid][i] = round(float(fr.get("score") or 0), 2)
            except ValueError:
                pass
            starters = [p for p in (fr.get("starters") or "").split(",") if p]
            if not starters:
                starters = [p["id"] for p in as_list(fr.get("player")) if p.get("status") == "starter"]
            for pid in starters:
                used[fid].append({"week": ROUNDS[i], "pid": pid})
                player_ids.add(pid)

    # player names
    pinfo = {}
    ids = sorted(player_ids)
    for k in range(0, len(ids), 150):
        data = get(pub, host, "players", PLAYERS=",".join(ids[k:k + 150]))
        for p in as_list(data.get("players", {}).get("player")):
            last, _, first = p.get("name", "").partition(", ")
            nm = f"{first[:1]}. {last}" if first else last
            pos = "Def" if p.get("position") in ("Def", "DEF", "TMDL") else p.get("position", "")
            pinfo[p["id"]] = {"name": nm if pos != "Def" else last, "pos": pos, "nfl": p.get("team", "")}

    played = [i for i in range(len(weeks)) if any(s[i] is not None for s in scores.values())]
    teams = []
    for fid, f in franchises.items():
        tot = round(sum(s for s in scores[fid] if s is not None), 2)
        teams.append({"fid": fid, "name": f.get("name", fid), "weekly": scores[fid], "total": tot})
    winners = []
    for i in played:
        top = max((s[i] or 0) for s in scores.values())
        if top > 0:
            winners.append({"week": ROUND_NAMES[i], "score": top,
                            "teams": [franchises[fid].get("name", fid) for fid, s in scores.items() if (s[i] or 0) == top]})
    write("standings.json", {"updated": now, "weeks": ROUNDS, "teams": teams, "weeklyWinners": winners})
    write("used.json", {"updated": now, "teams": {
        fid: {"name": franchises[fid].get("name", fid),
              "used": [{"week": u["week"], "pid": u["pid"], **pinfo.get(u["pid"], {"name": u["pid"], "pos": "?", "nfl": ""})} for u in lst]}
        for fid, lst in used.items()}})

    # My Teams lookup — needs commissioner login to see owner emails
    jar = login_cookies()
    if jar is not None:
        priv = get(opener(jar), host, "league")["league"]
        entries = {}
        for f in as_list(priv["franchises"]["franchise"]):
            em = f.get("email", "")
            if not em:
                continue
            key = hashlib.sha256(base_email(em).encode()).hexdigest()
            masked = em[:2] + "•••@" + em.split("@")[-1] if "@" in em else ""
            entries.setdefault(key, []).append({"fid": f["id"], "name": f.get("name", f["id"]),
                                                "email": masked, "linked": bool(f.get("username"))})
        write("myteams.json", {"updated": now, "entries": entries})


if __name__ == "__main__":
    try:
        main()
    except Exception as e:  # noqa: BLE001
        print("MFL fetch failed:", e, file=sys.stderr)
        sys.exit(1)
