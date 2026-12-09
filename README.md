# The Playoff Challenge — website + automation

```
site/                 the website (plain HTML/CSS/JS, no build step)
  assets/config.js    ← all settings: fee, LeagueSafe link, MFL league ID, lock times
  data/*.json         standings / used players / My Teams (sample data until MFL is live)
apps-script/Code.gs   registration + LeagueSafe payment matching (Google Apps Script)
scripts/fetch_mfl.py  pulls MFL data into site/data (run by GitHub Actions)
.github/workflows/    schedule for fetch_mfl.py
```

## 1. Put it on GitHub
1. Create a new **private** repo on github.com (e.g. `theplayoffchallenge`).
2. Upload everything in this folder (drag-and-drop on the repo page works), keeping the folders.

## 2. Host it on Cloudflare (free)
The repo deploys as a Cloudflare **Worker** (`wrangler.jsonc`): it serves the `site/` folder and runs the
two live-data endpoints in `worker/` (`/api/pool`, `/api/live`). Every push to `main` redeploys automatically.
1. Workers & Pages → the `playoff-challenge` project is already connected to this repo.
2. Settings → Variables and secrets: add `MFL_HOST`, `MFL_LEAGUE_ID`, `MFL_YEAR` (plain text). They are kept on each deploy.
3. Settings → Domains & Routes → Add custom domain `theplayoffchallenge.com` (and `www`). Then cancel Carrd.

## 3. Registration + payment backend (Google Sheet)
Do this while signed in to **the Gmail account that receives LeagueSafe commissioner emails**
(likely thepffl2002@gmail.com) — the script reads that inbox.
1. Create a Google Sheet named "Playoff Challenge 2026".
2. Extensions → **Apps Script** → paste `apps-script/Code.gs` → Save.
3. Project Settings → **Script properties**, add:
   | Property | Value |
   |---|---|
   | ADMIN_EMAIL | where the daily summary goes |
   | LEAGUESAFE_URL | your LeagueSafe league join link |
   | SITE_URL | https://theplayoffchallenge.com |
   | MAILCHIMP_KEY / MAILCHIMP_LIST | optional — API key and audience ID |
4. Run the `setup` function once (approve the permissions). It creates the tabs and the
   10-minute payment check + 7 am daily summary. It also schedules the New Year’s Free Entry Drawing for 12:01 AM ET Jan 1 (and the Kickoff drawing for 9 AM Jan 16): it catches up on payments, draws, emails the winner (cc you), and the home page shows the winner automatically. Never draws twice.
5. **Deploy → New deployment → Web app**: Execute as *Me*, Who has access *Anyone*. Copy the URL.
6. Paste that URL into `registerEndpoint` in `site/assets/config.js`, and the LeagueSafe link into `leagueSafeUrl`. Commit.

Sheet tabs: **Registrations** (one row per person), **Teams** (one row per team — this is what the
MFL team-creation step reads), **Payments** (every LeagueSafe notice). If a payment can't be matched
automatically, it's marked *Review* and you get an email: type the RegID in *MatchedRegID* and it
applies on the next run.

> The LeagueSafe email parser is a best guess until we see a real "member paid" notice.
> Forward the first one and the patterns in `parseLeagueSafe_()` get tightened.

## 4. MFL data (after MFL opens playoff leagues, ~Dec 28)
1. In the repo: Settings → Secrets and variables → Actions → add secrets
   `MFL_LEAGUE_ID`, `MFL_USER`, `MFL_PASS` (commissioner login — used **only** to read team emails for
   the My Teams lookup; scores and lineups are read logged-out, so nothing shows before lock).
2. In `site/assets/config.js` set `mfl.host` and `mfl.leagueId`.
3. Actions tab → "Update standings from MFL" → **Run workflow** to test. It then runs on its own
   (every 30 min during game windows, hourly otherwise) and only commits when data changes.
4. Delete the sample files' `"demo": true` data by letting the first run overwrite them.


## Players set lineups on this site (no MFL accounts)
Players sign in on **My Teams** with an emailed one-time link (no passwords), see all their teams, and set
each lineup in the builder. On Save, the Apps Script sends it to MFL with MFL's own lineup import
(`TYPE=lineup`, `FRANCHISE_ID=`) using the commissioner login, logs it in the **Lineups** tab, and emails a
receipt. MFL still enforces the lock and the one-start rule. Live scoring and the player list come through
two small Cloudflare functions in `worker/functions/`.

Setup once the playoff league exists (~Dec 28):
1. Apps Script → Script properties: `MFL_HOST` (e.g. www43.myfantasyleague.com), `MFL_LEAGUE_ID`,
   `MFL_YEAR` = 2026, `MFL_USER` and `MFL_PASS` (commissioner login).
2. Cloudflare → playoff-challenge → Settings → Variables and secrets: `MFL_HOST`, `MFL_LEAGUE_ID`, `MFL_YEAR`. Redeploy.
3. Put each paid team's MFL franchise number in the Teams tab's `MFL_FID` column (the team-creation
   step will do this automatically once built).
4. Test with your own team: set a lineup on the site, then check it on MFL's Submit Lineup page.
   Also test a partial lineup (fewer than 9) to confirm MFL accepts it with your position limits.
5. Lock times live in two places: `weeks` in `site/assets/config.js` and `WEEKS` in `Code.gs`.

## Drawings
Two automatic drawings: New Year’s Free Entry (tickets earned by Dec 31, drawn 12:01 AM Jan 1) and Kickoff Free Entry
(earned by Fri Jan 15, drawn 9 AM Sat Jan 16). Every New Year’s ticket also counts in Kickoff. Tickets = paid entries +
referrals of NEW players who pay (max 5) + no-purchase free tickets. Paste every past player's email into a tab named
**PastPlayers** (column A) (from the past_players.csv file sent separately; keep it out of the repo) so only genuinely new players earn referral credit. Dates live in TWO places — `drawings` in
`site/assets/config.js` and `DRAWINGS` at the top of `apps-script/Code.gs`. Change both, then run
`setup` again. Winners are emailed (cc you), logged in the **Drawing** tab, and shown on the home page.
Free (no-purchase) tickets come in through `free.html` and land in the **FreeTickets** tab.

## Returning-player link (Mailchimp)
Use this as the button link in emails to past players — it pre-fills their name and email:
```
https://theplayoffchallenge.com/register.html?n=*|URL:FNAME|*%20*|URL:LNAME|*&e=*|URL:EMAIL|*&src=returning
```
Add `&c=3` to pre-select a number of entries. The `src` value is saved in the Registrations tab so
you can see how many came back from the email.

## Still to build
- **MFL team creation**: reads paid rows in the Teams tab, fills MFL's Franchise Setup page with
  each team's name and the owner's email, and writes the franchise number back to `MFL_FID`.
  No MFL invites are sent — players use this site. Built once the league exists.


## Email sending (do this before launch)
A plain Gmail account can only send to 100 people a day from a script; a lock day can exceed that.
1. Create a free Brevo account (about 300 emails/day free). Verify a sender, ideally `play@theplayoffchallenge.com` (add the DNS records Brevo shows you in Cloudflare).
2. In Apps Script → Project settings → Script properties add `BREVO_KEY` (your Brevo API key), `SENDER_EMAIL` and optionally `REPLY_TO`.
Without them, email falls back to Gmail and you get a warning when only 15 sends are left for the day.
Lineup receipts are limited to one per team every 10 minutes; if someone edits again inside that window, a final receipt with the latest lineup follows within about 10 minutes.

## Sign-in
The sign-in email contains a 6-digit code (in the subject line) and a link. The code is typed on the page where they asked for it, which avoids email apps opening links in their own browser. Codes expire in 30 minutes and allow 5 tries.

## Lineup reminders
An hourly job emails anyone with a paid team that has no saved lineup, once, about 3 hours before each lock. You get a one-line count each time. Re-run `setup()` once to add the hourly trigger.

## Dates
Lock times and drawing dates live in `Code.gs` (WEEKS, DRAWINGS). The site reads them from `?action=config`, so change them there. `config.js` values are only a fallback.

## Payouts
`payoutTiers` in `site/assets/config.js`: about the top 10% paid, from the pool left after the four weekly prizes. The home and Rules pages show the table with a field-size picker.

## Champions
Edit `site/data/champions.json`, newest season first:
`{"seasons":[{"season":"2025","team":"Team name","owner":"First L.","points":"312.4","runnerUp":"Team name","entries":39,"prize":800}]}`

## Yearly reminders
- Brevo API keys expire after 90 days without use. Before next season, create a new key in Brevo (Transactional email: All) and replace `BREVO_KEY` in Script properties.
- Around Jan 10, consider upgrading Brevo to Starter (~$9) for January only to remove the 300/day limit; cancel after the Super Bowl.

## Help desk auto-replies
Emails to play@theplayoffchallenge.com get one automatic first reply (checked every 10 minutes with payments):
the sender's own team/payment/lineup status plus matching FAQ answers. Refunds, disputes, score complaints and
anything unclear get "Joel will reply personally" and are starred. Max one auto-reply per sender per day; the
original stays unread. Everything is logged in the HelpLog tab and summarized in the daily email.
Edit answers in `HELP_TOPICS` in Code.gs. Turn off with Script property `HELP_AUTOREPLY` = `off`.
