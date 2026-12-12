"""
The Playoff Challenge — branded Mailchimp emails.

Builds every campaign as finished HTML (table layout, inline styles, 600px, phone-first)
and, with --push, saves them to Mailchimp as DRAFTS aimed at the right tags.
Nothing is ever sent or scheduled by this script: Joel reviews and presses Send.

  python scripts/emails.py --preview            # writes site/email/<key>.html for review
  python scripts/emails.py --push launch-2025   # create/update that draft in Mailchimp
  python scripts/emails.py --push all-launch    # all five registration emails
  python scripts/emails.py --push recap         # weekly recap from site/data + emails/notes.md
  add --test you@example.com to also send Mailchimp test emails of the drafts

Needs MAILCHIMP_KEY and MAILCHIMP_LIST in the environment for --push (GitHub secrets).
Standard library only.
"""
import argparse, html, json, math, os, re, sys, urllib.request, urllib.error, base64
from datetime import datetime, timezone, timedelta

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SITE = "https://theplayoffchallenge.com"
IMG = SITE + "/assets/email/"
REG = SITE + "/register.html"
STATS = "https://script.google.com/macros/s/AKfycbyCyDRTzFgJt8MgQJf4WPs65pqy6Ych7LzBNCihOy2ycl7tRFBEHdpt70F7DYznbJlh/exec?action=stats"
FROM_NAME = "The Playoff Challenge"
REPLY_TO = "play@theplayoffchallenge.com"

NAVY, GREEN, GOLD, INK, MUTED, PAPER = "#0c1a22", "#0f5c55", "#f6c343", "#1a2328", "#5b6870", "#f3f5f6"
HEAD = "Oswald,'Arial Narrow',Impact,Arial,sans-serif"
BODY = "Helvetica,Arial,sans-serif"


# ------------------------------------------------------------------ payouts (same math as site/assets/app.js)
def _cfg():
    txt = open(os.path.join(ROOT, "site/assets/config.js"), encoding="utf-8").read()
    def arr(name):
        m = re.search(name + r":\s*\[(.*?)\n\s*\],", txt, re.S)
        return m.group(1) + "\n"
    fee = int(re.search(r"entryFee:\s*(\d+)", txt).group(1))
    weekly = [(int(a), int(b)) for a, b in re.findall(r"\{\s*min:\s*(\d+),\s*prize:\s*(\d+)\s*\}", arr("weeklyPrizeTiers"))]
    tiers = []
    for m in re.finditer(r"\{\s*min:\s*(\d+),\s*pct:\s*(.*?)\s*\},?\s*\n", arr("payoutTiers")):
        expr = m.group(2)
        base = [float(x) for x in re.search(r"\[(.*?)\]", expr).group(1).split(",")]
        for n, v in re.findall(r"Array\((\d+)\)\.fill\(([\d.]+)\)", expr):
            base += [float(v)] * int(n)
        tiers.append((int(m.group(1)), base))
    weeks = [dict(round=r, lock=l) for r, l in re.findall(r'round:\s*"([^"]+)".*?lock:\s*"([^"]+)"', arr("weeks"))]
    return fee, weekly, tiers, weeks

FEE, WEEKLY, TIERS, WEEKS = _cfg()
_m = re.search(r"ringCost:\s*(\d+)", open(os.path.join(ROOT, "site/assets/config.js"), encoding="utf-8").read())
RING = int(_m.group(1)) if _m else 0

def weekly_prize(n):
    p = WEEKLY[0][1]
    for mn, pr in WEEKLY:
        if n >= mn: p = pr
    return p

def net_pool(n): return max(0, n * FEE - weekly_prize(n) * 4 - RING)

def pay_target(n):
    i = 0
    while i + 1 < len(TIERS) and n >= TIERS[i + 1][0]: i += 1
    A = TIERS[i][1]; B = TIERS[i + 1][1] if i + 1 < len(TIERS) else A
    f = max(0, (n - TIERS[i][0]) / (TIERS[i + 1][0] - TIERS[i][0])) if i + 1 < len(TIERS) else 0
    L = max(len(A), len(B))
    p = [(A[k] if k < len(A) else 0) * (1 - f) + (B[k] if k < len(B) else 0) * f for k in range(L)]
    p = p[:min(L, max(3, int(math.floor(n * 0.1 + 0.5))))]
    s = sum(p)
    return [net_pool(n) * x / s for x in p]

def whole(t):
    r = [math.floor(x) for x in t]
    r[0] += int(math.floor(sum(t) + 0.5)) - sum(r)
    return r

def share(d, w):
    W = sum(w); raw = [d * x / W for x in w]; fl = [math.floor(x) for x in raw]
    left = d - sum(fl)
    for _, i in sorted([(raw[i] - fl[i], i) for i in range(len(w))], key=lambda z: (-z[0], z[1]))[:left]:
        fl[i] += 1
    return fl

def pay_rows(N):
    START, MIN = 25, 2 * FEE
    if N <= START: return whole(pay_target(max(1, N)))
    r = whole(pay_target(START))
    for n in range(START + 1, N + 1):
        d = net_pool(n) - net_pool(n - 1)
        t = pay_target(n); last = r[-1]
        if last < MIN:
            g = min(d, MIN - last); r[-1] += g; d -= g
        elif len(r) < len(t) and d >= FEE:
            r.append(d); d = 0
        if d > 0:
            deff = [max(0, (t[k] if k < len(t) else 0) - x) for k, x in enumerate(r)]
            add = share(d, deff if any(v > 0 for v in deff) else [t[k] if k < len(t) else 1 for k in range(len(r))])
            r = [x + a for x, a in zip(r, add)]
    return r

def first_prize(n): return pay_rows(n)[0]


# ------------------------------------------------------------------ building blocks
e = html.escape
def money(n): return "${:,.0f}".format(n)

def p(text, size=16, color=INK, align="left", mt=0, mb=16):
    return f'<p style="margin:{mt}px 0 {mb}px;font-family:{BODY};font-size:{size}px;line-height:1.55;color:{color};text-align:{align}">{text}</p>'

def h(text, size=26, color=INK, align="left", mb=10):
    return f'<h2 style="margin:0 0 {mb}px;font-family:{HEAD};font-weight:700;font-size:{size}px;line-height:1.15;letter-spacing:.3px;text-transform:uppercase;color:{color};text-align:{align}">{text}</h2>'

def button(label, url=REG):
    return f'''<table role="presentation" cellpadding="0" cellspacing="0" border="0" align="center" style="margin:6px auto 4px"><tr><td align="center" bgcolor="{GOLD}" style="border-radius:8px;box-shadow:0 3px 0 #c99a1c">
<a href="{url}" target="_blank" style="display:inline-block;padding:16px 34px;font-family:{HEAD};font-weight:700;font-size:20px;letter-spacing:1px;text-transform:uppercase;color:{NAVY};text-decoration:none;border-radius:8px">{label}</a></td></tr></table>'''

def section(inner, bg="#ffffff", pad="28px 32px"):
    return f'<tr><td class="px" style="background:{bg};padding:{pad}">{inner}</td></tr>'

def news_strip(tag, title, text):
    return section(f'''<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:{NAVY};border-radius:12px;border-left:6px solid {GOLD}"><tr><td style="padding:20px 22px">
<p style="margin:0 0 6px;font-family:{BODY};font-size:12px;font-weight:700;letter-spacing:3px;text-transform:uppercase;color:{GOLD}">&#9679; {tag}</p>
<p style="margin:0 0 8px;font-family:{HEAD};font-weight:700;font-size:28px;line-height:1.1;text-transform:uppercase;color:#ffffff">{title}</p>
<p style="margin:0;font-family:{BODY};font-size:16px;line-height:1.5;color:#d8e2e6">{text}</p></td></tr></table>''', pad="24px 32px 4px")

def stats(items):
    cells = "".join(f'''<td class="stat" width="{100//len(items)}%" align="center" style="padding:4px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:{PAPER};border-radius:10px"><tr><td align="center" style="padding:14px 6px">
<p class="sn" style="margin:0;font-family:{HEAD};font-weight:700;font-size:30px;line-height:1;color:{GREEN}">{a}</p>
<p class="sl" style="margin:6px 0 0;font-family:{BODY};font-size:12px;font-weight:700;letter-spacing:1px;text-transform:uppercase;color:{MUTED}">{b}</p></td></tr></table></td>''' for a, b in items)
    return section(f'<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>{cells}</tr></table>', pad="8px 26px")

def steps(items):
    rows = "".join(f'''<tr><td width="44" valign="top" style="padding:0 12px 14px 0"><div style="width:36px;height:36px;line-height:36px;border-radius:50%;background:{GREEN};color:#fff;text-align:center;font-family:{HEAD};font-weight:700;font-size:18px">{i}</div></td>
<td valign="top" style="padding:2px 0 14px"><p style="margin:0;font-family:{BODY};font-size:16px;line-height:1.45;color:{INK}"><b>{a}</b><br><span style="color:{MUTED}">{b}</span></p></td></tr>''' for i, (a, b) in enumerate(items, 1))
    return f'<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">{rows}</table>'

def bullets(items):
    rows = "".join(f'<tr><td width="22" valign="top" style="padding:2px 0 8px;font-family:{BODY};font-size:16px;color:{GOLD};font-weight:700">&#9733;</td><td style="padding:2px 0 8px;font-family:{BODY};font-size:16px;line-height:1.5;color:{INK}">{t}</td></tr>' for t in items)
    return f'<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">{rows}</table>'

def callout(title, text, color=GREEN):
    return f'''<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#fff8e1;border:2px solid {GOLD};border-radius:12px"><tr><td style="padding:18px 20px">
<p style="margin:0 0 6px;font-family:{HEAD};font-weight:700;font-size:20px;text-transform:uppercase;color:{color}">{title}</p>
<p style="margin:0;font-family:{BODY};font-size:15px;line-height:1.5;color:{INK}">{text}</p></td></tr></table>'''

def deadlines(rows):
    tr = "".join(f'<tr><td style="padding:10px 12px;border-bottom:1px solid #e3e8ea;font-family:{BODY};font-size:15px;color:{INK}"><b>{a}</b></td><td style="padding:10px 12px;border-bottom:1px solid #e3e8ea;font-family:{BODY};font-size:15px;color:{MUTED}">{b}</td></tr>' for a, b in rows)
    return f'<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border:1px solid #e3e8ea;border-radius:10px;border-collapse:separate">{tr}</table>'

def champ_row():
    return section(f'''<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:{NAVY};border-radius:12px"><tr>
<td width="120" valign="middle" style="padding:16px 8px 16px 20px"><img src="{IMG}email-champ-2025.png" width="96" alt="2025 champion banner: Freaks 1" style="display:block;width:96px;height:auto;border:0"></td>
<td valign="middle" style="padding:16px 20px 16px 8px"><p style="margin:0 0 4px;font-family:{BODY};font-size:12px;font-weight:700;letter-spacing:3px;color:{GOLD}">REIGNING CHAMPION</p>
<p style="margin:0 0 6px;font-family:{HEAD};font-weight:700;font-size:26px;text-transform:uppercase;color:#fff">Freaks 1 &middot; Shawn F.</p>
<p style="margin:0;font-family:{BODY};font-size:15px;line-height:1.45;color:#d8e2e6">Shawn is the only two-time champion (2015 and 2025). <b style="color:{GOLD}">Can anyone stop him from making it three?</b></p></td></tr></table>''', pad="8px 32px 24px")

def ring_row(title="New this year: a championship ring"):
    return section(f'''<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border:1px solid #e3e8ea;border-radius:12px"><tr>
<td width="150" valign="middle" style="padding:14px 6px 14px 16px"><img src="{IMG}email-ring.jpg" width="130" alt="The Playoff Challenge champion's ring, black and gold" style="display:block;width:130px;height:auto;border:0"></td>
<td valign="middle" style="padding:14px 18px 14px 6px"><p style="margin:0 0 6px;font-family:{HEAD};font-weight:700;font-size:22px;text-transform:uppercase;color:{INK}">{title}</p>
<p style="margin:0;font-family:{BODY};font-size:15px;line-height:1.45;color:{MUTED}">The champion gets this ring on top of first-place money. Ring by TrophySmack, ordered through LeagueSafe.</p></td></tr></table>''', pad="6px 32px 18px")

def signoff(extra=""):
    return section(p("Good luck,<br><b>Joel</b><br><span style='color:%s'>Commissioner, The Playoff Challenge</span>" % MUTED, mb=0) + (p(extra, size=14, color=MUTED, mt=14, mb=0) if extra else ""), pad="4px 32px 28px")

def layout(subject, preheader, blocks, header="email-header.jpg", header_alt="The Playoff Challenge: Use him once. Choose wisely."):
    return f'''<!DOCTYPE html>
<html lang="en" xmlns="http://www.w3.org/1999/xhtml"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="x-apple-disable-message-reformatting">
<meta name="color-scheme" content="light"><meta name="supported-color-schemes" content="light">
<title>{e(subject)}</title>
<link href="https://fonts.googleapis.com/css2?family=Oswald:wght@600;700&display=swap" rel="stylesheet">
<style>
body{{margin:0;padding:0;background:{PAPER}}} img{{border:0;line-height:100%;outline:none;text-decoration:none}}
@media only screen and (max-width:620px){{
 .wrap{{width:100%!important}} .px{{padding-left:20px!important;padding-right:20px!important}}
 .sn{{font-size:22px!important}} .sl{{font-size:10px!important;letter-spacing:.5px!important}}
}}
</style></head>
<body style="margin:0;padding:0;background:{PAPER}">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent">{e(preheader)}&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:{PAPER}"><tr><td align="center" style="padding:20px 10px">
<table role="presentation" class="wrap" width="600" cellpadding="0" cellspacing="0" border="0" style="width:600px;max-width:600px;background:#ffffff;border-radius:14px;overflow:hidden;box-shadow:0 2px 10px rgba(0,0,0,.06)">
<tr><td style="padding:0;background:{NAVY}"><a href="{SITE}" target="_blank"><img src="{IMG}{header}" width="600" alt="{e(header_alt)}" style="display:block;width:100%;max-width:600px;height:auto"></a></td></tr>
{"".join(blocks)}
</table>
<table role="presentation" class="wrap" width="600" cellpadding="0" cellspacing="0" border="0" style="width:600px;max-width:600px"><tr><td class="px" style="padding:18px 24px;text-align:center;font-family:{BODY};font-size:12px;line-height:1.6;color:{MUTED}">
<a href="{SITE}" style="color:{GREEN};font-weight:700;text-decoration:none">theplayoffchallenge.com</a> &middot; <a href="mailto:{REPLY_TO}" style="color:{MUTED}">{REPLY_TO}</a><br>
Fan-run contest. Not affiliated with the NFL, MyFantasyLeague or LeagueSafe. Entry fees are held by LeagueSafe and 100% go to prizes.<br>
You’re getting this because you’ve played The Playoff Challenge. <a href="*|UNSUB|*" style="color:{MUTED}">Unsubscribe</a> &middot; <a href="*|UPDATE_PROFILE|*" style="color:{MUTED}">Update preferences</a><br>
*|LIST:ADDRESSLINE|*
</td></tr></table>
</td></tr></table></body></html>'''


# ------------------------------------------------------------------ the five registration emails
LAST_YEAR = 39
HELLO = "Hi *|FNAME|*,"
NO_MFL = ("New for 2026", "No MyFantasyLeague (MFL) account needed",
          "One email, one sign-in, <b style='color:#fff'>every team</b>. Set every lineup right on theplayoffchallenge.com from your phone, in under a minute. No MFL passwords, no juggling logins.")
STATS3 = [(money(FEE), "per team"), ("Up to 3", "teams each"), ("Top 10%", "get paid")]
HOW = [("Register in 2 minutes", "Name your team(s) at theplayoffchallenge.com."),
       ("Pay on LeagueSafe", "$25 a team. You’re confirmed within minutes, and your team is set up automatically. No waiting on an invite."),
       ("Set lineups on your phone", "A new lineup every round, Wild Card to Super Bowl. Start a player once and he’s gone.")]

def stats_live():
    try:
        with urllib.request.urlopen(STATS, timeout=20) as r:
            return json.load(r)
    except Exception:
        return {}

def campaigns(live=None):
    live = live if live is not None else {}
    n_paid = int(live.get("paidEntries") or 0)
    fp_last = first_prize(LAST_YEAR)
    C = {}

    C["launch-2025"] = dict(
        title="TPC 2026 · 1 Launch · 2025 players", date="Tue Dec 15, 10:00 AM ET",
        subject="No MFL account this year. One sign-in, every team.",
        preheader="The Playoff Challenge is back. $25 a team, Wild Card through the Super Bowl.",
        include=["2025 Players"], exclude=["2026 Paid"],
        blocks=[
            section(h("The Playoff Challenge is back", 30) + p(HELLO) + p("Thanks for playing last year. We’re back for the NFL playoffs, and the #1 complaint from last season is fixed.", mb=0), pad="30px 32px 8px"),
            news_strip(*NO_MFL),
            stats(STATS3),
            section(h("Same game you know", 22) + p("A new lineup every playoff round. Once you start a player, he’s gone for the rest of the playoffs. <b>Use him once. Choose wisely.</b>") +
                    bullets(["<b>No more waiting:</b> pay on LeagueSafe and you’re confirmed within minutes. Your team is set up automatically, no invite to wait on",
                             f"Highest score each round wins at least {money(weekly_prize(1))}",
                             f"At last year’s {LAST_YEAR} teams, first place pays about <b>{money(fp_last)}</b> plus a <b>custom championship ring</b>, and prizes only go up as more teams join",
                             "Private group leaderboards for your fantasy league or office crew",
                             "Live scoring, and a calendar that reminds you before every lock"]), pad="18px 32px 6px"),
            ring_row(),
            section(callout("Get in early: 2 shots at a free entry", "Every team paid by <b>Dec 31</b> is a ticket in the New Year’s Free Entry Drawing, and counts again in the Kickoff drawing on Jan 16. Bring in a friend who’s never played and earn a bonus ticket (up to 5).") , pad="8px 32px 18px"),
            section(button("Register now") + p("Takes about 2 minutes. Closes at Wild Card kickoff, <b>Sat Jan 16, 4:30 PM ET</b>.", size=14, color=MUTED, align="center", mt=10, mb=0), pad="6px 32px 22px"),
            champ_row(),
            signoff("P.S. Shawn F. has won it twice. Don’t let him hang a third banner."),
        ])

    C["launch-lapsed"] = dict(
        title="TPC 2026 · 2 Launch · lapsed engaged", date="Wed Dec 16, 10:00 AM ET",
        subject="The Playoff Challenge is back, with no MFL account needed",
        preheader="The one-and-done playoff contest you played is easier than ever.",
        include=["Lapsed Engaged"], exclude=["2026 Paid"],
        blocks=[
            section(h("Remember this one?", 30) + p(HELLO) + p("You’ve played The Playoff Challenge before, so you know the hook: a new lineup every playoff round, and once you start a player you can’t use him again.", mb=0), pad="30px 32px 8px"),
            news_strip("It’s back, and easier", "The part everyone hated is gone", "No MyFantasyLeague account. One email and one sign-in for <b style='color:#fff'>all your teams</b>. Set every lineup on your phone in under a minute."),
            stats(STATS3),
            section(h("How it works", 22) + steps(HOW), pad="20px 32px 4px"),
            ring_row(),
            section(callout("Free entry chances", "Every team paid by <b>Dec 31</b> is a ticket in the New Year’s Free Entry Drawing, and counts again in the Kickoff drawing on Jan 16. Winner gets their $25 back or a free extra team."), pad="6px 32px 18px"),
            section(button("Get back in") + p("Got a group chat or fantasy league that would play? Start a private group leaderboard after you register and send them the invite link.", size=14, color=MUTED, align="center", mt=12, mb=0), pad="6px 32px 22px"),
            champ_row(),
            signoff("Registration closes at Wild Card kickoff, Sat Jan 16, 4:30 PM ET."),
        ])

    C["newyear"] = dict(
        title="TPC 2026 · 3 New Year’s drawing reminder", date="Tue Dec 29, 10:00 AM ET",
        subject="Pay by Dec 31 = two shots at a free entry",
        preheader="New Year’s tickets count in both drawings.",
        include=["TPC List"], exclude=["Lapsed Low", "2026 Paid"],
        blocks=[
            section(h("Two shots at a free entry", 30) + p(HELLO) + p("Quick one: the <b>New Year’s Free Entry Drawing</b> closes <b>Thursday, Dec 31 at 11:59 PM ET</b>.", mb=0), pad="30px 32px 10px"),
            section(deadlines([("Thu Dec 31, 11:59 PM ET", "New Year’s tickets close"), ("Fri Jan 1, 12:01 AM ET", "New Year’s drawing"), ("Sat Jan 16, 9:00 AM ET", "Kickoff drawing: New Year’s tickets count again")]), pad="8px 32px 16px"),
            section(p("Every team you register and pay for by then is a ticket. The winner gets their $25 back or a free extra team.") + button("Register now"), pad="4px 32px 20px"),
            news_strip(*NO_MFL),
            section(p("Already registered but haven’t paid? Pay on LeagueSafe with the same name you registered under. Your team shows as paid on My Teams within minutes.", size=14, color=MUTED, mb=0), pad="18px 32px 8px"),
            signoff(),
        ])

    C["lapsed-low"] = dict(
        title="TPC 2026 · 4 One-shot · lapsed low", date="Tue Jan 5, 10:00 AM ET",
        subject="Still up for playoff fantasy? (No MFL account needed)",
        preheader="$25 a team. Wild Card to the Super Bowl. Sign up in 2 minutes.",
        include=["Lapsed Low"], exclude=["2026 Paid"],
        blocks=[
            section(h("It’s been a while", 30) + p(HELLO) + p("The Playoff Challenge, the one-and-done NFL playoff fantasy contest, is running again, and it’s much easier to play.", mb=0), pad="30px 32px 8px"),
            news_strip(*NO_MFL),
            stats(STATS3),
            section(button("Take a look") + p("Registration closes Sat Jan 16, 4:30 PM ET. Not interested? No hard feelings, the unsubscribe link is below.", size=14, color=MUTED, align="center", mt=12, mb=0), pad="18px 32px 22px"),
            signoff(),
        ])

    fp_now = first_prize(max(n_paid, 3)) if n_paid >= 10 else None
    C["last-call"] = dict(
        title="TPC 2026 · 5 Last call", date="Thu Jan 14, 10:00 AM ET",
        subject=(f"Last call: {money(fp_now)} to first place, and it closes Saturday" if n_paid >= 25
                 else "Last call: the Playoff Challenge closes Saturday at kickoff"),
        preheader=(f"{n_paid} teams are in, and the prize only goes up. Free-entry tickets close Friday night." if n_paid >= 25
                   else "Free-entry tickets close Friday night."),
        include=["TPC List"], exclude=["2026 Paid"],
        blocks=[
            section(h("Last call", 34) + p(HELLO) + p("Wild Card weekend kicks off Saturday, and that’s when registration closes for good.", mb=0), pad="30px 32px 10px"),
            (stats([(str(n_paid), "teams in"), (money(fp_now), "1st place now"), (money(weekly_prize(n_paid)), "weekly high")]) if fp_now else stats(STATS3)),
            section(deadlines([("Fri Jan 15, 11:59 PM ET", "Last tickets for the Kickoff Free Entry Drawing"), ("Sat Jan 16, 9:00 AM ET", "Kickoff drawing"), ("Sat Jan 16, 4:30 PM ET", "Registration closes · Wild Card lineups lock")]), pad="14px 32px 16px"),
            section(p("$25 a team, up to 3, and <b>no MyFantasyLeague account needed</b>. Register, pay on LeagueSafe, and set your Wild Card lineup on your phone.") + button("Get in before kickoff"), pad="4px 32px 22px"),
            ring_row("Win the ring"),
            champ_row(),
            signoff(),
        ])
    wc = WEEKS[0]
    wc_lock = datetime.fromisoformat(wc["lock"]).astimezone(timezone(timedelta(hours=-5)))
    C["kickoff"] = dict(
        title="TPC 2026 · 6 Kickoff · paid players", date="Wed Jan 13, 12:00 PM ET",
        subject="You’re in. Wild Card lineups lock Saturday",
        preheader="Plus: every friend you bring in by Friday night is another free-entry ticket for you.",
        include=["2026 Paid"], exclude=[],
        blocks=[
            section(h("You’re in. Let’s go.", 30) + p(HELLO) + p(f"The playoff field is set. <b>Wild Card lineups lock {wc_lock.strftime('%A, %b %-d at %-I:%M %p ET')}</b>, at the first kickoff of the round.", mb=0), pad="30px 32px 8px"),
            section(button("Set my lineup", SITE + "/myteams.html"), pad="10px 32px 18px"),
            section(h("Quick refresher", 22) + bullets([
                "9 starters each round: QB, 2 RB, 3 WR, TE, flex and a defense",
                "Use each player once. Once he starts for you, he’s gone for the rest of the playoffs",
                "Partial lineups are fine if you run out of players at a position",
                "Change your lineup as often as you like until the lock"]), pad="14px 32px 6px"),
            section(callout("Bring a friend, earn a ticket",
                "Everyone who’s never played before and signs up with your link and pays by <b>Friday, Jan 15 at 11:59 PM ET</b> is another ticket for you in the Kickoff Free Entry Drawing (up to 5). The drawing is Saturday at 9 AM."
                f'<br><br><a href="{{{{INVITE}}}}" style="color:{GREEN};font-weight:700">Your invite link: {{{{INVITE}}}}</a>'
                "<br><span style='color:#5b6870;font-size:14px'>Forward this email or text the link. Registration closes at Saturday’s lock.</span>"), pad="10px 32px 14px"),
            section(p("<b>Playing with your league or office?</b> Start a private group on My Teams and send them the invite link. You’ll get your own leaderboard inside the contest.", size=15) +
                    p(f'<a href="{SITE}/myteams.html" style="color:{GREEN};font-weight:700">Start a group</a> &middot; <a href="{SITE}/rules.html" style="color:{GREEN};font-weight:700">Full rules</a>', size=15, mb=0), pad="10px 32px 18px"),
            signoff("Lineup reminders come from play@theplayoffchallenge.com 3 hours before each lock if a team has no lineup."),
        ])
    return C


# ------------------------------------------------------------------ weekly recap (from the site's MFL data)
def recap():
    s = json.load(open(os.path.join(ROOT, "site/data/standings.json"), encoding="utf-8"))
    u = json.load(open(os.path.join(ROOT, "site/data/used.json"), encoding="utf-8"))
    notes_path = os.path.join(ROOT, "emails/notes.md")
    notes = open(notes_path, encoding="utf-8").read().strip() if os.path.exists(notes_path) else ""
    teams = sorted(s.get("teams", []), key=lambda t: -t.get("total", 0))
    wk = s.get("weeks") or ["WC", "DIV", "CONF", "SB"]
    done = max([i for i in range(len(wk)) if any(t.get("weekly", [None] * 4)[i] is not None for t in teams)] or [0])
    names = {"WC": "Wild Card", "DIV": "Divisional", "CONF": "Conference", "SB": "Super Bowl"}
    rnd = names.get(wk[done], wk[done])
    now = datetime.now(timezone.utc)
    nxt = next((w for w in WEEKS if datetime.fromisoformat(w["lock"]) > now), None)

    ww = (s.get("weeklyWinners") or [])
    hi = ww[-1] if ww else None
    top = teams[:10]
    rank_rows, rank, last = [], 0, None
    for i, t in enumerate(top):
        if t["total"] != last: rank, last = i + 1, t["total"]
        medal = {1: "#f6c343", 2: "#c9d1d6", 3: "#d79a5b"}.get(rank)
        badge = f'<span style="display:inline-block;width:24px;height:24px;line-height:24px;border-radius:50%;background:{medal};text-align:center;font-weight:700;color:{NAVY}">{rank}</span>' if medal else str(rank)
        wkpts = t.get("weekly", [None] * 4)[done]
        rank_rows.append(f'<tr><td style="padding:9px 8px;border-bottom:1px solid #e3e8ea;font-family:{BODY};font-size:15px">{badge}</td><td style="padding:9px 8px;border-bottom:1px solid #e3e8ea;font-family:{BODY};font-size:15px;color:{INK}"><b>{e(t["name"])}</b></td><td align="right" style="padding:9px 8px;border-bottom:1px solid #e3e8ea;font-family:{BODY};font-size:14px;color:{MUTED}">{"" if wkpts is None else f"{wkpts:.1f}"}</td><td align="right" style="padding:9px 8px;border-bottom:1px solid #e3e8ea;font-family:{BODY};font-size:15px;color:{GREEN}"><b>{t["total"]:.1f}</b></td></tr>')
    table = f'''<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
<th align="left" style="padding:6px 8px;font-family:{BODY};font-size:11px;letter-spacing:1px;color:{MUTED}">#</th><th align="left" style="padding:6px 8px;font-family:{BODY};font-size:11px;letter-spacing:1px;color:{MUTED}">TEAM</th>
<th align="right" style="padding:6px 8px;font-family:{BODY};font-size:11px;letter-spacing:1px;color:{MUTED}">{e(wk[done])}</th><th align="right" style="padding:6px 8px;font-family:{BODY};font-size:11px;letter-spacing:1px;color:{MUTED}">TOTAL</th></tr>{"".join(rank_rows)}</table>'''

    # most-started players this round (each player once per team)
    starters = [t for t in u.get("teams", {}).values() if any(x["week"] == wk[done] for x in t["used"])]
    cnt = {}
    for t in starters:
        seen = {}
        for x in t["used"]:
            if x["week"] == wk[done]: seen[x.get("pid") or x["name"]] = x
        for x in seen.values():
            cnt.setdefault(x.get("pid") or x["name"], dict(x, c=0))["c"] += 1
    popular = sorted(cnt.values(), key=lambda x: (-x["c"], x["name"]))[:5]
    pop_rows = "".join(f'<tr><td style="padding:7px 0;font-family:{BODY};font-size:15px;color:{INK}"><b>{e(x["name"])}</b> <span style="color:{MUTED};font-size:13px">{e(x["pos"])} · {e(x["nfl"])}</span></td><td align="right" style="padding:7px 0;font-family:{HEAD};font-weight:700;font-size:18px;color:{GREEN}">{round(100 * x["c"] / max(1, len(starters)))}%</td></tr>' for x in popular)

    def md(t):
        t = e(t)
        t = re.sub(r"\*\*(.+?)\*\*", r"<b>\1</b>", t)
        return "".join(p(x.replace("\n", "<br>")) for x in t.split("\n\n") if x.strip())

    blocks = [section(h(f"{rnd} round recap", 30) + p(f"{len(teams)} teams · standings through the {rnd} round.", color=MUTED, mb=0), pad="28px 32px 10px")]
    if hi:
        blocks.append(section(callout(f"{rnd} high score · {hi['score']:.1f} pts", f"<b>{', '.join(e(x) for x in hi['teams'])}</b> takes the weekly prize of {money(weekly_prize(len(teams)))}." + (" Tied teams split it." if len(hi['teams']) > 1 else "")), pad="8px 32px 14px"))
    if notes:
        blocks.append(section(h("From the commissioner", 20) + md(notes), pad="16px 32px 4px"))
    blocks.append(section(h("Top 10", 22) + table + p(f'<a href="{SITE}/standings.html" style="color:{GREEN};font-weight:700">Full standings</a>', size=14, mt=12, mb=0), pad="16px 32px 18px"))
    if popular:
        blocks.append(section(h(f"Most started in the {rnd} round", 20) + f'<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">{pop_rows}</table>' + p(f'<a href="{SITE}/used.html" style="color:{GREEN};font-weight:700">Who you’ve used and who’s left</a>', size=14, mt=12, mb=0), pad="10px 32px 18px"))
    if nxt:
        lock = datetime.fromisoformat(nxt["lock"]).astimezone(timezone(timedelta(hours=-5)))
        blocks.append(section(news_strip("Up next", f"{e(nxt['round'])} lineups lock", lock.strftime("%A, %b %-d at %-I:%M %p ET") + ". A missing lineup scores zero.") .replace('<tr><td class="px"', '<tr><td class="px"'), pad="0"))
        blocks.append(section(button("Set your lineup", SITE + "/myteams.html"), pad="18px 32px 10px"))
    if wk[done] == wk[-1]:   # Super Bowl scored: this is the season wrap-up
        blocks.append(section(callout("Thanks for playing. One favor?",
            "If you enjoyed this year’s Playoff Challenge, please leave a quick review on LeagueSafe. "
            "It takes 30 seconds and helps new players trust the league next season. "
            "Log in at leaguesafe.com, open <b>The 2026 Playoff Challenge</b>, and tap <b>Review commissioner</b>.")
            + button("Leave a review", "https://www.leaguesafe.com"), pad="12px 32px 18px"))
    blocks.append(signoff())
    title_round = rnd
    return dict(
        title=f"TPC 2026 · Weekly recap · {title_round}", date="after each round",
        subject=f"{rnd} recap: {teams[0]['name']} leads" if teams else f"{rnd} recap",
        preheader=(f"High score: {', '.join(hi['teams'])} ({hi['score']:.1f}). " if hi else "") + (f"{nxt['round']} locks soon." if nxt else ""),
        include=["2026 Paid"], exclude=[], blocks=blocks, header="email-recap.jpg", demo=bool(s.get("demo")))


# ------------------------------------------------------------------ Mailchimp (drafts only)
class MC:
    def __init__(self, key, list_id):
        self.key, self.list = key, list_id
        self.base = f"https://{key.split('-')[-1]}.api.mailchimp.com/3.0"
        self.auth = "Basic " + base64.b64encode(f"x:{key}".encode()).decode()

    def call(self, method, path, body=None):
        req = urllib.request.Request(self.base + path, method=method, data=json.dumps(body).encode() if body is not None else None,
                                     headers={"Authorization": self.auth, "Content-Type": "application/json"})
        try:
            with urllib.request.urlopen(req, timeout=60) as r:
                t = r.read().decode()
                return json.loads(t) if t else {}
        except urllib.error.HTTPError as err:
            raise SystemExit(f"Mailchimp {method} {path} failed: {err.code} {err.read().decode()[:600]}")

    def tags(self):
        out, off = {}, 0
        while True:
            j = self.call("GET", f"/lists/{self.list}/segments?type=static&count=1000&offset={off}&fields=segments.id,segments.name,segments.member_count,total_items")
            for sgm in j.get("segments", []): out[sgm["name"]] = sgm
            off += 1000
            if off >= j.get("total_items", 0): return out

    def members_of(self, seg_id):
        out, off = [], 0
        while True:
            j = self.call("GET", f"/lists/{self.list}/segments/{seg_id}/members?count=1000&offset={off}&fields=members.email_address,total_items")
            out += [m["email_address"] for m in j.get("members", [])]
            off += 1000
            if off >= j.get("total_items", 0): return out

    def ensure_contest_list(self):
        """'TPC List' = everyone in 2025 Players, Lapsed Engaged, Lapsed Low or 2026 Registered (kept in step each push)."""
        tags = self.tags()
        if "TPC List" not in tags:
            tags["TPC List"] = self.call("POST", f"/lists/{self.list}/segments", {"name": "TPC List", "static_segment": []})
        have = set(x.lower() for x in self.members_of(tags["TPC List"]["id"]))
        want = []
        for name in ["2025 Players", "Lapsed Engaged", "Lapsed Low", "2026 Registered"]:
            if name in tags:
                want += [m for m in self.members_of(tags[name]["id"]) if m.lower() not in have]
        want = sorted(set(want))
        for i in range(0, len(want), 500):
            self.call("POST", f"/lists/{self.list}/segments/{tags['TPC List']['id']}", {"members_to_add": want[i:i + 500]})
        print(f"TPC List: added {len(want)}, now {len(have) + len(want)} contacts")
        return self.tags()

    def upsert(self, key, c, html_body, tags, test=None):
        missing = [t for t in c["include"] + c["exclude"] if t not in tags and t != "2026 Paid"]
        if missing:
            raise SystemExit(f"{key}: these tags don't exist in the audience yet: {', '.join(missing)} — re-import with the tag applied.")
        conds = [{"condition_type": "StaticSegment", "field": "static_segment", "op": "static_is", "value": tags[t]["id"]} for t in c["include"]]
        conds += [{"condition_type": "StaticSegment", "field": "static_segment", "op": "static_not", "value": tags[t]["id"]} for t in c["exclude"] if t in tags]
        body = {"type": "regular",
                "recipients": {"list_id": self.list, "segment_opts": {"match": "all", "conditions": conds}},
                "settings": {"title": c["title"], "subject_line": c["subject"], "preview_text": c["preheader"],
                             "from_name": FROM_NAME, "reply_to": REPLY_TO, "auto_footer": False, "inline_css": False}}
        existing = self.call("GET", "/campaigns?status=save&count=200&fields=campaigns.id,campaigns.settings.title")
        cid = next((x["id"] for x in existing.get("campaigns", []) if x["settings"]["title"] == c["title"]), None)
        if cid:
            self.call("PATCH", f"/campaigns/{cid}", body); verb = "updated"
        else:
            cid = self.call("POST", "/campaigns", body)["id"]; verb = "created"
        if "{{INVITE}}" in html_body:
            fields = self.call("GET", f"/lists/{self.list}/merge-fields?count=100&fields=merge_fields.tag,merge_fields.name").get("merge_fields", [])
            tag = next((f["tag"] for f in fields if f["name"].strip().lower() == "invite link"), None)
            if not tag: raise SystemExit("The 'Invite Link' field isn't in the audience yet: deploy the new Code.gs and run mcSyncAll first.")
            html_body = html_body.replace("{{INVITE}}", f"*|{tag}|*")
        self.call("PUT", f"/campaigns/{cid}/content", {"html": html_body})
        info = self.call("GET", f"/campaigns/{cid}?fields=recipients.recipient_count,web_id")
        print(f"{key}: draft {verb} — '{c['title']}' → {info.get('recipients', {}).get('recipient_count', '?')} recipients (suggested send: {c['date']})")
        if test:
            self.call("POST", f"/campaigns/{cid}/actions/test", {"test_emails": [x.strip() for x in test.split(",")], "send_type": "html"})
            print(f"   test email sent to {test}")


def build(key, c):
    return layout(c["subject"], c["preheader"], c["blocks"], c.get("header", "email-header.jpg"))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--preview", action="store_true")
    ap.add_argument("--push", help="campaign key, 'all-launch' or 'recap'")
    ap.add_argument("--test", help="comma-separated test addresses")
    a = ap.parse_args()
    live = stats_live() if a.push in ("last-call", "all-launch") else {}
    allc = campaigns(live)
    if a.preview:
        out = os.path.join(ROOT, "site/email"); os.makedirs(out, exist_ok=True)
        items = list(allc.items())
        try: items.append(("recap", recap()))
        except Exception as ex: print("recap preview skipped:", ex)
        for k, c in items:
            page = build(k, c).replace("{{INVITE}}", SITE + "/register.html?ref=TPC2026-EXAMPLE").replace("<head>", '<head>\n<meta name="robots" content="noindex">', 1)
            open(os.path.join(out, k + ".html"), "w", encoding="utf-8").write(page)
            print("wrote site/email/%s.html" % k)
    if a.push:
        key, lst = os.environ.get("MAILCHIMP_KEY"), os.environ.get("MAILCHIMP_LIST")
        if not key or not lst: raise SystemExit("MAILCHIMP_KEY and MAILCHIMP_LIST must be set")
        mc = MC(key, lst)
        tags = mc.ensure_contest_list()
        if a.push == "recap":
            r = recap()
            if r.get("demo"): raise SystemExit("standings are still sample data — the recap is built once real games are scored")
            mc.upsert("recap", r, build("recap", r), tags, a.test)
        else:
            keys = [k for k in allc if k != "kickoff"] if a.push == "all-launch" else [a.push]
            for k in keys:
                if k not in allc: raise SystemExit("unknown campaign " + k)
                mc.upsert(k, allc[k], build(k, allc[k]), tags, a.test)
        print("\nDrafts only — nothing was sent. Review them in Mailchimp → Campaigns and press Send or Schedule.")


if __name__ == "__main__":
    main()
