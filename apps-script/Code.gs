/**
 * THE PLAYOFF CHALLENGE — registration + payment matching backend
 * Runs free inside Google Apps Script, attached to one Google Sheet.
 *
 * What it does
 *  1. doPost   – receives sign-ups from register.html and writes them to the sheet
 *  2. doGet    – ?action=stats returns public counts (paid entries) for the home page
 *  3. processLeagueSafe – every 10 min, reads LeagueSafe "paid" emails in this Gmail,
 *                 matches each payment to a registration, marks teams paid, emails the player
 *  4. dailySummary – one email a day to the commissioner: registered vs paid vs unmatched
 *  5. Mailchimp sync – adds/tag registrants ("2026 Registered", "2026 Paid")
 *  6. Player API – email sign-in links, "my teams", and lineup submission to MFL
 *                 through the commissioner connection, with a receipt email and a log
 *
 * Setup: see README.md in this folder.
 */

const P = PropertiesService.getScriptProperties();
// States where paid fantasy contests aren't permitted (or need a licence). Keep in step with site/assets/config.js.
const BLOCKED_STATES = ['HI', 'ID', 'MT', 'NV', 'WA'];
const CFG = {
  season: Number(P.getProperty('SEASON') || 2026),
  fee: Number(P.getProperty('ENTRY_FEE') || 25),
  maxPerPerson: Number(P.getProperty('MAX_PER_PERSON') || 3),
  admin: P.getProperty('ADMIN_EMAIL') || Session.getEffectiveUser().getEmail(),
  leagueSafeUrl: P.getProperty('LEAGUESAFE_URL') || 'https://www.leaguesafe.com/',
  siteUrl: P.getProperty('SITE_URL') || 'https://theplayoffchallenge.com',
  mcKey: P.getProperty('MAILCHIMP_KEY') || '',      // e.g. abc123-us7
  mcList: P.getProperty('MAILCHIMP_LIST') || '',    // audience ID
  // Gmail search for LeagueSafe payment notices. Adjust once we see a real one.
  lsQuery: P.getProperty('LS_QUERY') || 'from:noreply@leaguesafe.com subject:"payment to" newer_than:90d -label:tpc-processed',
};

// Free-entry drawings. Tickets: 1 per entry paid on LeagueSafe by the deadline, plus 1 per NEW player
// you referred who paid by the deadline (max REFERRAL_CAP), plus the no-purchase free tickets.
// Every ticket earned for an earlier drawing also counts in every later one (New Year's → Kickoff).
// Keep in sync with `drawings` in site/assets/config.js. Run setup() again after changing.
const DRAWINGS = [
  { id: 'EB', name: 'New Year’s Free Entry', deadline: '2026-12-31T23:59:00-05:00', drawAt: '2027-01-01T00:01:00-05:00', fn: 'drawEB' },
  { id: 'LC', name: 'Kickoff Free Entry', deadline: '2027-01-15T23:59:00-05:00', drawAt: '2027-01-16T09:00:00-05:00', fn: 'drawLC' },
];
const REFERRAL_CAP = 5;
const regClose_ = () => new Date(P.getProperty('REG_CLOSE') || '2027-01-16T16:30:00-05:00');   // Wild Card kickoff
const fmtET_ = (d) => Utilities.formatDate(new Date(d), 'America/New_York', "EEE MMM d 'at' h:mm a 'ET'");
const openDrawing_ = () => DRAWINGS.find((d) => new Date() < new Date(d.deadline)) || null;

const SHEETS = {
  reg: ['RegID', 'Submitted', 'Name', 'Email', 'BaseEmail', 'PayEmail', 'Entries', 'State',
        'Status', 'PaidEntries', 'PaidAt', 'PaymentIDs', 'Source', 'Notes', 'Referrer', 'NewPlayer', 'LSName'],
  help: ['Received', 'MsgID', 'From', 'Subject', 'Topics', 'Action'],
  teams: ['RegID', 'TeamNo', 'TeamName', 'TeamEmail', 'Paid', 'PaidAt', 'MFL_FID', 'InviteSent', 'Managed', 'Notes'],
  // Managed: legacy flag for teams set up by hand; leave FALSE.
  free: ['Submitted', 'Drawing', 'Name', 'Email', 'BaseEmail'],
  lineups: ['Submitted', 'Email', 'RegID', 'FID', 'Team', 'Week', 'Starters', 'Names', 'MFLResult'],
  sessions: ['Session', 'Email', 'Created', 'LastUsed'],
  pay: ['MsgID', 'Received', 'PayerName', 'PayerEmail', 'Amount', 'Entries', 'MatchedRegID', 'Status', 'Subject', 'Snippet'],
  // Group leaderboards: a team (RegID#TeamNo) can be in any number of groups
  groups: ['Code', 'Name', 'OwnerEmail', 'Created'],
  gmembers: ['Code', 'TeamKey', 'Email', 'Added'],
};

/* ------------------------------------------------------------------ */
/* Sheet helpers                                                       */
/* ------------------------------------------------------------------ */
function sh_(name) {
  const ss = SpreadsheetApp.getActive();
  const title = { reg: 'Registrations', teams: 'Teams', pay: 'Payments', help: 'HelpLog', free: 'FreeTickets', lineups: 'Lineups', sessions: 'Sessions', groups: 'Groups', gmembers: 'GroupMembers' }[name];
  let s = ss.getSheetByName(title);
  if (!s) {
    s = ss.insertSheet(title);
    s.appendRow(SHEETS[name]);
    s.setFrozenRows(1);
    s.getRange(1, 1, 1, SHEETS[name].length).setFontWeight('bold');
  } else if (SHEETS[name] && s.getLastColumn() < SHEETS[name].length) {
    // a newer version added columns: add the missing headers on the right
    const have = s.getLastColumn();
    s.getRange(1, have + 1, 1, SHEETS[name].length - have).setValues([SHEETS[name].slice(have)]).setFontWeight('bold');
  }
  return s;
}
function rows_(name) {
  const s = sh_(name), v = s.getDataRange().getValues(), h = v.shift();
  return v.map((r, i) => { const o = { _row: i + 2 }; h.forEach((k, j) => (o[k] = r[j])); return o; });
}
function set_(name, rowNum, field, value) {
  const col = SHEETS[name].indexOf(field) + 1;
  sh_(name).getRange(rowNum, col).setValue(value);
}
function json_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}
/** lowercase, trim, Gmail dots and +tags removed — must match app.js baseEmail() */
function baseEmail_(e) {
  e = String(e || '').trim().toLowerCase();
  const parts = e.split('@'); if (parts.length !== 2) return e;
  let [u, d] = parts;
  u = u.split('+')[0];
  if (d === 'gmail.com' || d === 'googlemail.com') { u = u.replace(/\./g, ''); d = 'gmail.com'; }
  return u + '@' + d;
}
const validEmail_ = (e) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e);
const money_ = (n) => '$' + Number(n).toFixed(0);

/* ------------------------------------------------------------------ */
/* 1. Registration                                                     */
/* ------------------------------------------------------------------ */
function doPost(e) {
  let p = {};
  try { p = JSON.parse(e.postData.contents || '{}'); } catch (err) { return json_({ ok: false, error: 'Bad request' }); }
  if (PLAYER_API[p.action]) {
    try { return json_(PLAYER_API[p.action](p)); }
    catch (err) { console.error(err); return json_({ ok: false, error: String(err.message || err) }); }
  }
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(20000);
    if (p.hp) return json_({ ok: true, regId: 'OK' });            // honeypot: silently drop bots
    if (p.action === 'free') return freeEntry_(p);
    const name = String(p.name || '').trim().slice(0, 80);
    const email = String(p.email || '').trim().toLowerCase();
    const payEmail = String(p.payEmail || email).trim().toLowerCase();
    // One email per person: every team uses it (MFL accounts aren't needed — lineups go through this site)
    const teams = (p.teams || []).map((t) => ({ name: String(t.name || '').trim().slice(0, 32), email }));
    if (!name) return json_({ ok: false, error: 'Please enter your name' });
    if (!validEmail_(email) || !validEmail_(payEmail)) return json_({ ok: false, error: 'Please check your email address' });
    if (new Date() >= regClose_())
      return json_({ ok: false, error: 'Registration is closed. The Wild Card round has kicked off.' });
    if (BLOCKED_STATES.indexOf(String(p.state || '').toUpperCase()) >= 0)
      return json_({ ok: false, error: 'Sorry, the contest isn’t open to residents of ' + String(p.state).toUpperCase() + ', where paid fantasy contests aren’t permitted.' });
    if (!teams.length || teams.length > CFG.maxPerPerson) return json_({ ok: false, error: 'Choose 1 to ' + CFG.maxPerPerson + ' entries' });
    if (teams.some((t) => !t.name)) return json_({ ok: false, error: 'Every team needs a name' });
    if (new Set(teams.map((t) => t.name.toLowerCase())).size !== teams.length) return json_({ ok: false, error: 'Give each team its own name' });

    const base = baseEmail_(email);
    const existing = rows_('reg').filter((r) => r.BaseEmail === base && r.Status !== 'Removed');
    const already = existing.reduce((a, r) => a + Number(r.Entries || 0), 0);
    if (already + teams.length > CFG.maxPerPerson)
      return json_({ ok: false, error: 'That would put you over ' + CFG.maxPerPerson + ' entries (you already have ' + already + ')' });

    const usedNames = new Set(rows_('teams').map((t) => String(t.TeamName).trim().toLowerCase()));
    const clash = teams.find((t) => usedNames.has(t.name.toLowerCase()));
    if (clash) return json_({ ok: false, error: '“' + clash.name + '” is taken — pick another team name' });

    const regId = 'TPC' + CFG.season + '-' + Utilities.getUuid().slice(0, 6).toUpperCase();
    const now = new Date();
    const referrer = String(p.referrer || '').trim().slice(0, 80);
    const newPlayer = !pastPlayers_().has(base) && !existing.length;   // never played before (past lists + this year)
    sh_('reg').appendRow([regId, now, name, email, base, payEmail, teams.length,
      String(p.state || ''), 'Awaiting payment', 0, '', '', String(p.src || '').slice(0, 30), '', referrer, newPlayer,
      String(p.lsName || '').trim().slice(0, 80)]);
    teams.forEach((t, i) => sh_('teams').appendRow([regId, i + 1, t.name, t.email, false, '', '', false, false, '']));

    sendRegEmail_(name, email, regId, teams, String(p.lsName || '').trim());
    mcUpsert_(email, name, [CFG.season + ' Registered']);
    CacheService.getScriptCache().remove('stats');
    return json_({ ok: true, regId });
  } catch (err) {
    console.error(err);
    return json_({ ok: false, error: 'Server busy' });
  } finally {
    lock.releaseLock();
  }
}

function sendRegEmail_(name, email, regId, teams, lsName) {
  const total = teams.length * CFG.fee;
  const list = teams.map((t, i) => (i + 1) + '. ' + t.name).join('\n');
  sendMail_({
    to: email,
    name: 'The Playoff Challenge',
    subject: 'You’re registered — one step left: pay on LeagueSafe',
    body:
      'Hi ' + name.split(' ')[0] + ',\n\n' +
      'Your ' + teams.length + (teams.length === 1 ? ' entry is' : ' entries are') + ' saved (Registration ID ' + regId + '):\n' + list + '\n\n' +
      'Last step: pay ' + money_(total) + ' on LeagueSafe:\n' + CFG.leagueSafeUrl + '\n\n' +
      'LeagueSafe tells us who paid by name, so we\'ll match your payment to the name on your LeagueSafe account: ' + (lsName || name) +
        '. If your LeagueSafe name is different, just reply and tell us. Paying for more than one team? One payment for the total, or one per team, both work.\n\n' +
      'LeagueSafe holds the prize pool until winners are paid — the commissioner never holds your money, and we will never ask for card or bank details by email.\n\n' +
      'No MyFantasyLeague account needed: you’ll set every lineup on ' + CFG.siteUrl + '/myteams.html once the playoff league opens after Week 16. Sign in there with this email.\n\n' +
      'Questions? Just reply.\n— The Playoff Challenge\n' + CFG.siteUrl,
  });
}

/* ------------------------------------------------------------------ */
/* 2. Public stats                                                      */
/* ------------------------------------------------------------------ */
function doGet(e) {
  const action = (e && e.parameter && e.parameter.action) || 'stats';
  if (action === 'config') return json_(publicConfig_());
  if (action === 'group') return json_(groupPublic_(e.parameter.code));
  if (action !== 'stats') return json_({ ok: false });
  const cache = CacheService.getScriptCache();
  const hit = cache.get('stats');
  if (hit) return ContentService.createTextOutput(hit).setMimeType(ContentService.MimeType.JSON);
  const regs = rows_('reg').filter((r) => r.Status !== 'Removed');
  const out = JSON.stringify({
    paidEntries: regs.reduce((a, r) => a + Number(r.PaidEntries || 0), 0),
    registeredEntries: regs.reduce((a, r) => a + Number(r.Entries || 0), 0),
    // newest paid teams for the home page "just joined" line: team names only, never player names
    recent: rows_('teams').filter((t) => t.Paid === true && t.PaidAt && !/^test/i.test(String(t.TeamName)))
      .sort((a, b) => new Date(b.PaidAt) - new Date(a.PaidAt)).slice(0, 6).map((t) => String(t.TeamName).slice(0, 32)),
    drawings: DRAWINGS.reduce((o, d) => {
      const w = P.getProperty('WIN_' + d.id);
      o[d.id] = { tickets: ticketPool_(d).length, winner: w ? JSON.parse(w) : null };
      return o;
    }, {}),
    updated: new Date().toISOString(),
  });
  cache.put('stats', out, 300);
  return ContentService.createTextOutput(out).setMimeType(ContentService.MimeType.JSON);
}

/* ------------------------------------------------------------------ */
/* 3. LeagueSafe payment matching (time-driven trigger, every 10 min)   */
/* ------------------------------------------------------------------ */
function processLeagueSafe() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) return;
  try {
    const label = GmailApp.getUserLabelByName('tpc-processed') || GmailApp.createLabel('tpc-processed');
    const seen = new Set(rows_('pay').map((r) => r.MsgID));
    const threads = GmailApp.search(CFG.lsQuery, 0, 50);
    threads.forEach((th) => {
      th.getMessages().forEach((m) => {
        if (seen.has(m.getId())) return;
        const parsed = parseLeagueSafe_(m);
        if (!parsed) return;                         // not a payment notice
        sh_('pay').appendRow([m.getId(), m.getDate(), parsed.name, parsed.email, parsed.amount, parsed.entries, '', 'New', m.getSubject(), parsed.snippet]);
      });
      th.addLabel(label);
    });
    matchPayments_();
    try { createMflTeams_(); } catch (e) { console.error('createMflTeams_', e); }
    flushReceipts_();
    try { answerHelp_(); } catch (e) { console.error('answerHelp_', e); }
  } finally {
    lock.releaseLock();
  }
}

/**
 * LeagueSafe's commissioner notice (confirmed Dec 2026):
 *   Subject: "Joel Washam made a $25.00 payment to The Playoff Challenge"
 * It has the payer's LeagueSafe name and the amount, but NOT their email.
 * Receipts, commissioner notes and reminders are ignored.
 */
function parseLeagueSafe_(m) {
  if (!/@leaguesafe\.com/i.test(m.getFrom() || '')) return null;     // only LeagueSafe's own notice, never a forwarded copy
  const subject = m.getSubject() || '';
  const sm = subject.match(/^(.+?)\s+made a \$\s?([\d,]+(?:\.\d{2})?)\s+payment to\b/i);
  if (!sm) return null;
  const amount = Number(sm[2].replace(/,/g, ''));
  const body = m.getPlainBody() || '';
  return {
    name: sm[1].trim(),
    email: '',
    amount,
    entries: amount ? Math.floor(amount / CFG.fee + 0.001) : 0,
    snippet: body.replace(/\s+/g, ' ').slice(0, 300),
  };
}

/** Name matching: LeagueSafe gives only the payer's account name */
function normName_(x) {
  return String(x || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/\b(jr|sr|ii|iii|iv)\b\.?/g, '').replace(/[^a-z ]/g, ' ').replace(/\s+/g, ' ').trim();
}
function findByName_(regs, payName, entries) {
  const open = regs.filter((r) => Number(r.PaidEntries) < Number(r.Entries));
  const n = normName_(payName), parts = n.split(' '), first = parts[0], last = parts[parts.length - 1];
  const names = (r) => [normName_(r.Name), normName_(r.LSName)].filter(Boolean);
  const tries = [
    (r) => names(r).includes(n),                                                     // exact
    (r) => names(r).some((x) => { const p = x.split(' '); return p[0] === first && p[p.length - 1] === last; }),  // ignore middle names
    (r) => names(r).some((x) => { const p = x.split(' '); return p[p.length - 1] === last && p[0][0] === first[0]; }), // Mike/Michael
  ];
  for (const t of tries) {
    let c = open.filter(t);
    if (c.length > 1 && entries) c = c.filter((r) => Number(r.Entries) - Number(r.PaidEntries) === entries);  // break ties on amount
    if (c.length === 1) return c[0];
    if (c.length > 1) return null;                                                   // ambiguous: ask Joel
  }
  return null;
}

function matchPayments_() {
  // Review rows are retried every run too: someone who pays first and registers later is matched automatically.
  const pays = rows_('pay').filter((p) => p.Status === 'New' || p.Status === 'Review');
  if (!pays.length) return;
  const regs = rows_('reg').filter((r) => r.Status !== 'Removed');
  const unmatched = [];
  pays.forEach((p) => {
    if (p.Status === 'New' && p.Received && new Date(p.Received) >= regClose_()) {   // paid after the Wild Card lock
      set_('pay', p._row, 'Status', 'Late: refund');
      sendMail_(CFG.admin, 'Playoff Challenge: payment after registration closed',
        p.PayerName + ' paid $' + p.Amount + ' on LeagueSafe at ' + fmtET_(p.Received) + ', after the Wild Card lock.\n' +
        'No team was created. Refund it on LeagueSafe (league page → owner → refund).\n\nSheet: ' + SpreadsheetApp.getActive().getUrl());
      return;
    }
    let reg = null;
    if (p.MatchedRegID) reg = regs.find((r) => r.RegID === String(p.MatchedRegID).trim());   // manual match typed in by Joel
    if (!reg && p.PayerEmail) {
      const b = baseEmail_(p.PayerEmail);
      const cands = regs.filter((r) => baseEmail_(r.PayEmail) === b || r.BaseEmail === b);
      reg = cands.find((r) => Number(r.PaidEntries) < Number(r.Entries)) || null;
    }
    if (!reg && p.PayerName) reg = findByName_(regs, p.PayerName, Number(p.Entries));   // only if unambiguous
    if (!reg || !p.Entries) {
      if (p.Status === 'New') { set_('pay', p._row, 'Status', 'Review'); unmatched.push(p); }   // tell Joel once, not every run
      return;
    }
    applyPayment_(reg, p);
  });
  if (unmatched.length) {
    sendMail_(CFG.admin, 'Playoff Challenge: ' + unmatched.length + ' LeagueSafe payment(s) need a match',
      'LeagueSafe only gives the payer\'s name, and these didn\'t match exactly one registration.\n' +
      'If they simply paid before registering, nothing to do: they match automatically within 10 minutes of registering.\n' +
      'Open the Payments tab, type the RegID (from the Registrations tab) into MatchedRegID for each row marked Review, ' +
      'and fix Entries if needed. It applies on the next run (within 10 minutes).\n\n' +
      unmatched.map((p) => '- ' + (p.PayerName || '?') + ' <' + (p.PayerEmail || '?') + '> ' + money_(p.Amount) + ' — ' + p.Subject).join('\n'));
  }
  CacheService.getScriptCache().remove('stats');
}

function applyPayment_(reg, p) {
  const now = new Date();
  const paidBefore = Number(reg.PaidEntries || 0);
  const added = addPaidExtras_(reg, Number(p.Entries) - (Number(reg.Entries) - paidBefore));   // paid for more teams than registered
  const paidNow = Math.min(Number(reg.Entries), paidBefore + Number(p.Entries));
  set_('reg', reg._row, 'PaidEntries', paidNow);
  set_('reg', reg._row, 'Status', paidNow >= Number(reg.Entries) ? 'Paid' : 'Partially paid');
  set_('reg', reg._row, 'PaidAt', reg.PaidAt || now);
  set_('reg', reg._row, 'PaymentIDs', [reg.PaymentIDs, p.MsgID].filter(String).join(','));
  set_('pay', p._row, 'MatchedRegID', reg.RegID);
  set_('pay', p._row, 'Status', 'Matched');
  if (Number(p.Entries) > Number(reg.Entries) - paidBefore) set_('pay', p._row, 'Status', 'Matched — overpaid, check');
  else if (added.length) set_('pay', p._row, 'Status', 'Matched (+' + added.length + ' team' + (added.length > 1 ? 's' : '') + ' added)');
  // flag that many teams as paid, in order
  const teams = rows_('teams').filter((t) => t.RegID === reg.RegID).sort((a, b) => a.TeamNo - b.TeamNo);
  teams.slice(0, paidNow).forEach((t) => { if (t.Paid !== true) { set_('teams', t._row, 'Paid', true); set_('teams', t._row, 'PaidAt', now); } });
  reg.PaidEntries = paidNow;
  sendMail_({
    to: reg.Email, name: 'The Playoff Challenge',
    subject: paidNow < Number(reg.Entries) ? 'Payment received — ' + paidNow + ' of ' + reg.Entries + ' entries paid' : 'Payment received — you’re in!',
    body: 'Hi ' + String(reg.Name).split(' ')[0] + ',\n\nWe matched your LeagueSafe payment. ' + paidNow + ' of ' + reg.Entries +
      ' entr' + (reg.Entries == 1 ? 'y is' : 'ies are') + ' paid.\n\n' +
      (paidNow < Number(reg.Entries) ? 'Still to pay: ' + (Number(reg.Entries) - paidNow) + ' more entr' + (Number(reg.Entries) - paidNow === 1 ? 'y' : 'ies') +
        ' ($' + CFG.fee * (Number(reg.Entries) - paidNow) + ' plus LeagueSafe’s fee). Pay on LeagueSafe with the same name and your other team' +
        (Number(reg.Entries) - paidNow === 1 ? '' : 's') + ' will be marked paid automatically: ' + (P.getProperty('LEAGUESAFE_URL') || 'https://www.leaguesafe.com/join/4490004') + '\n\n' : '') +
      (added.length ? 'You paid for ' + added.length + ' more team' + (added.length > 1 ? 's' : '') + ' than you registered, so we added ' +
        added.map((n) => '“' + n + '”').join(' and ') + ' for you. Want a different name? Rename ' + (added.length > 1 ? 'them' : 'it') +
        ' on My Teams any time before the Wild Card lock: ' + CFG.siteUrl + '/myteams.html\n\n' : '') +
      (openDrawing_() && new Date(p.Received) <= new Date(openDrawing_().deadline)
        ? 'You have ' + paidNow + ' ticket(s) in the ' + openDrawing_().name + ' Drawing for a free entry.\n\n' : '') +
      'Know someone new who’d play? Send them your link — every new player who pays earns you a bonus drawing ticket:\n' + CFG.siteUrl + '/register.html?ref=' + reg.RegID + '\n\n' +
      (kickoffSoon_()
        ? 'Wild Card lineups lock ' + fmtET_(openWeek_().lock) + '. Your team will be live within minutes: sign in at ' + CFG.siteUrl + '/myteams.html with this email and set your lineup. ' +
          'Quick refresher: 9 starters (QB, 2 RB, 3 WR, TE, flex, defense), use each player once for the whole playoffs, and partial lineups are fine if you run out.\n\nGood luck!\nThe Playoff Challenge'
        : 'Your teams go live after Week 16, when MyFantasyLeague (MFL) opens playoff leagues. Then sign in at ' + CFG.siteUrl + '/myteams.html with this email to set every lineup in one place. No MFL account needed.\n\nGood luck!\nThe Playoff Challenge'),
  });
  mcUpsert_(reg.Email, reg.Name, [CFG.season + ' Paid']);
}

// Overpayment: add the extra teams to the registration (up to the per-person cap) so nobody waits on Joel.
// Returns the new team names; anything over the cap stays flagged 'overpaid, check' for a refund.
function addPaidExtras_(reg, extra) {
  if (!(extra > 0)) return [];
  const have = rows_('reg').filter((r) => r.BaseEmail === reg.BaseEmail && r.Status !== 'Removed').reduce((a, r) => a + Number(r.Entries || 0), 0);
  const n = Math.min(extra, CFG.maxPerPerson - have);
  if (n <= 0) return [];
  const mine = rows_('teams').filter((t) => t.RegID === reg.RegID).sort((a, b) => a.TeamNo - b.TeamNo);
  const used = new Set(rows_('teams').map((t) => String(t.TeamName).trim().toLowerCase()));
  const stem = String((mine[0] && mine[0].TeamName) || String(reg.Name).split(' ')[0]).replace(/\s+\d+$/, '').slice(0, 29);
  const names = [];
  for (let k = 2; names.length < n && k < 50; k++) {
    const nm = stem + ' ' + k;
    if (!used.has(nm.toLowerCase())) { names.push(nm); used.add(nm.toLowerCase()); }
  }
  names.forEach((nm, i) => sh_('teams').appendRow([reg.RegID, mine.length + i + 1, nm, reg.Email, false, '', '', false, false, 'Added from overpayment']));
  reg.Entries = Number(reg.Entries) + names.length;
  set_('reg', reg._row, 'Entries', reg.Entries);
  return names;
}

/* ------------------------------------------------------------------ */
/* 4. Daily summary to the commissioner                                 */
/* ------------------------------------------------------------------ */
function dailySummary() {
  const regs = rows_('reg').filter((r) => r.Status !== 'Removed');
  const reg = regs.reduce((a, r) => a + Number(r.Entries), 0);
  const paid = regs.reduce((a, r) => a + Number(r.PaidEntries), 0);
  const review = rows_('pay').filter((p) => String(p.Status).indexOf('Review') === 0 || String(p.Status).indexOf('check') > -1).length;
  const teams = rows_('teams');
  const created = teams.filter((t) => t.MFL_FID).length;
  const paidTeams = teams.filter((t) => t.Paid === true).length;
  sendMail_(CFG.admin, 'Playoff Challenge daily: ' + paid + ' paid / ' + reg + ' registered',
    'Registered entries: ' + reg + '\nPaid entries: ' + paid + '\nPrize pool: ' + money_(paid * CFG.fee) +
    DRAWINGS.map((d) => '\n' + d.name + ' tickets: ' + ticketPool_(d).length + (P.getProperty('WIN_' + d.id) ? ' (drawn)' : '')).join('') +
    '\nPaid teams created on MFL: ' + created + ' / ' + paidTeams +
    '\nPayments needing review: ' + review + helpSummary_() + (recentMcError_() ? '\n\nMailchimp error in the last day: ' + recentMcError_() : '') + '\n\nSheet: ' + SpreadsheetApp.getActive().getUrl());
}

/* ------------------------------------------------------------------ */
/* 5. Mailchimp                                                         */
/* ------------------------------------------------------------------ */
// only errors from the last 24 hours show in the daily summary (older ones were fixed or retried)
function recentMcError_() {
  const e = P.getProperty('MC_LAST_ERROR') || '';
  const t = Date.parse(e.split(' ')[0]);
  return e && t && Date.now() - t < 86400000 ? e : '';
}

function mcUpsert_(email, name, tags) {
  if (!CFG.mcKey || !CFG.mcList) { console.warn('Mailchimp: MAILCHIMP_KEY or MAILCHIMP_LIST not set'); return { ok: false, error: 'MAILCHIMP_KEY or MAILCHIMP_LIST script property is missing' }; }
  try {
    const key = String(CFG.mcKey).trim(), list = String(CFG.mcList).trim();
    const dc = key.split('-').pop();
    const hash = Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, String(email).trim().toLowerCase())
      .map((b) => ('0' + (b & 0xff).toString(16)).slice(-2)).join('');
    const base = 'https://' + dc + '.api.mailchimp.com/3.0/lists/' + list + '/members/' + hash;
    const auth = { Authorization: 'Basic ' + Utilities.base64Encode('x:' + key) };
    const [first, ...rest] = String(name || '').trim().split(/\s+/);
    // skip_merge_validation: the audience has other required fields (from past years) we don't collect
    const extra = mcTeamFields_(email, key, list, dc, auth);     // this season's team names + team count
    const put = (withNames) => UrlFetchApp.fetch(base + '?skip_merge_validation=true', { method: 'put', contentType: 'application/json', headers: auth, muteHttpExceptions: true,
      payload: JSON.stringify(Object.assign({ email_address: String(email).trim(), status_if_new: 'subscribed' },
        withNames ? { merge_fields: Object.assign({ FNAME: first || '', LNAME: rest.join(' ') }, extra) } : (Object.keys(extra).length ? { merge_fields: extra } : {}))) });
    let r1 = put(true);
    if (r1.getResponseCode() === 400 && /merge field/i.test(r1.getContentText())) r1 = put(false);   // audience lacks FNAME/LNAME: add without names
    const r2 = UrlFetchApp.fetch(base + '/tags', { method: 'post', contentType: 'application/json', headers: auth, muteHttpExceptions: true,
      payload: JSON.stringify({ tags: tags.map((t) => ({ name: t, status: 'active' })) }) });
    const bad = [r1, r2].find((r) => r.getResponseCode() >= 300);
    if (bad) {
      let detail = bad.getContentText();
      try { const j = JSON.parse(detail); detail = j.title + ': ' + j.detail; } catch (e) {}
      const msg = email + ' → ' + bad.getResponseCode() + ' ' + detail.slice(0, 300);
      console.warn('Mailchimp', msg);
      P.setProperty('MC_LAST_ERROR', new Date().toISOString() + ' ' + msg);
      return { ok: false, error: msg };
    }
    return { ok: true };
  } catch (err) {
    console.warn('Mailchimp', err);
    P.setProperty('MC_LAST_ERROR', new Date().toISOString() + ' ' + email + ' → ' + err);
    return { ok: false, error: String(err) };
  }
}

/**
 * Mailchimp fields for a player's teams this season. Uses the audience's existing fields by name
 * ("Team Name", "Second Team Name - Optional") and creates "Third Team Name" and "<season> Teams" if missing.
 */
function mcTeamFields_(email, key, list, dc, auth) {
  try {
    const base = baseEmail_(email);
    const regIds = rows_('reg').filter((r) => r.BaseEmail === base && r.Status !== 'Removed').map((r) => r.RegID);
    if (!regIds.length) return {};
    const names = rows_('teams').filter((t) => regIds.indexOf(t.RegID) >= 0).sort((a, b) => a.RegID === b.RegID ? a.TeamNo - b.TeamNo : 0).map((t) => String(t.TeamName));
    const map = mcMergeMap_(list, dc, auth);
    const out = {};
    [map.team1, map.team2, map.team3].forEach((tag, i) => { if (tag) out[tag] = names[i] || ''; });
    if (map.count) out[map.count] = names.length;
    if (map.invite) out[map.invite] = 'https://theplayoffchallenge.com/register.html?ref=' + encodeURIComponent(regIds[0]);   // personal referral link
    return out;
  } catch (e) { console.warn('mcTeamFields_', e); return {}; }
}
function mcMergeMap_(list, dc, auth) {
  const cache = CacheService.getScriptCache(), hit = cache.get('mcmerge2_' + list);
  if (hit) return JSON.parse(hit);
  const url = 'https://' + dc + '.api.mailchimp.com/3.0/lists/' + list + '/merge-fields';
  const get = () => (JSON.parse(UrlFetchApp.fetch(url + '?count=100&fields=merge_fields.tag,merge_fields.name', { headers: auth, muteHttpExceptions: true }).getContentText()).merge_fields || []);
  let fields = get();
  const find = (re) => (fields.find((f) => re.test(String(f.name).trim())) || {}).tag || '';
  const make = (name, type) => {
    const r = UrlFetchApp.fetch(url, { method: 'post', contentType: 'application/json', headers: auth, muteHttpExceptions: true,
      payload: JSON.stringify({ name: name, type: type, required: false, public: false }) });
    return r.getResponseCode() < 300 ? JSON.parse(r.getContentText()).tag : '';
  };
  const map = {
    team1: find(/^team name$/i),
    team2: find(/^second team name/i),
    team3: find(/^third team name/i) || make('Third Team Name', 'text'),
    count: find(new RegExp('^' + CFG.season + ' teams$', 'i')) || make(CFG.season + ' Teams', 'number'),
    invite: find(/^invite link$/i) || make('Invite Link', 'text'),
  };
  cache.put('mcmerge2_' + list, JSON.stringify(map), 21600);
  return map;
}

/**
 * Run once from the editor (select mcSyncAll → Run): adds every registrant to Mailchimp with
 * "2026 Registered", plus "2026 Paid" for anyone who has paid. Safe to re-run. Read the log for results.
 */
function mcSyncAll() {
  const regs = rows_('reg').filter((r) => r.Status !== 'Removed' && r.Email);
  let ok = 0; const errs = [];
  regs.forEach((r) => {
    const tags = [CFG.season + ' Registered'].concat(Number(r.PaidEntries || 0) > 0 ? [CFG.season + ' Paid'] : []);
    const res = mcUpsert_(r.Email, r.Name, tags);
    res.ok ? ok++ : errs.push(res.error);
  });
  rows_('free').forEach((f) => { if (f.Email) { const res = mcUpsert_(f.Email, f.Name, [CFG.season + ' Free entry']); res.ok ? ok++ : errs.push(res.error); } });
  Logger.log('Mailchimp sync: ' + ok + ' OK, ' + errs.length + ' failed' + (errs.length ? '\n' + errs.join('\n') : ''));
}

/* ------------------------------------------------------------------ */
/* Setup helpers (run once from the editor)                             */
/* ------------------------------------------------------------------ */
function setup() {
  ['reg', 'teams', 'pay'].forEach(sh_);
  ScriptApp.getProjectTriggers().forEach((t) => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('processLeagueSafe').timeBased().everyMinutes(10).create();
  ScriptApp.newTrigger('remindLineups').timeBased().everyHours(1).create();
  ScriptApp.newTrigger('dailySummary').timeBased().atHour(7).everyDays(1).inTimezone('America/New_York').create();
  ['free', 'lineups', 'sessions'].forEach(sh_);
  sh_('sessions').hideSheet();   // sign-in tokens: keep out of sight
  DRAWINGS.forEach((d) => { if (new Date(d.drawAt) > new Date()) ScriptApp.newTrigger(d.fn).timeBased().at(new Date(d.drawAt)).create(); });
}
function onOpen() {
  SpreadsheetApp.getUi().createMenu('Playoff Challenge')
    .addItem('Check LeagueSafe emails now', 'processLeagueSafe')
    .addItem('Create MFL teams for paid entries now', 'createMflTeams')
    .addItem('Send daily summary now', 'dailySummary')
    .addItem('Draw New Year’s winner now (normally automatic)', 'drawEB')
    .addItem('Draw Kickoff winner now (normally automatic)', 'drawLC')
    .addToUi();
}

/* ------------------------------------------------------------------ */
/* Free-entry drawings — each runs itself at its drawAt (set by setup)  */
/* ------------------------------------------------------------------ */
function drawEB() { return drawWinner_('EB'); }
function drawLC() { return drawWinner_('LC'); }

/** Every ticket in drawing d. Tickets earned by an earlier drawing's deadline are included automatically,
 *  because each drawing counts everything up to its own (later) deadline. */
function ticketPool_(d) {
  const dl = new Date(d.deadline);
  const regs = {}, byBase = {};
  rows_('reg').filter((r) => r.Status !== 'Removed').forEach((r) => { regs[r.RegID] = r; (byBase[r.BaseEmail] = byBase[r.BaseEmail] || []).push(r); });
  const paidBy = {}, firstPaid = {};
  rows_('pay').filter((p) => String(p.Status).indexOf('Matched') === 0 && new Date(p.Received) <= dl).forEach((p) => {
    paidBy[p.MatchedRegID] = (paidBy[p.MatchedRegID] || 0) + Number(p.Entries || 0);
    const t = new Date(p.Received).getTime();
    if (!firstPaid[p.MatchedRegID] || t < firstPaid[p.MatchedRegID]) firstPaid[p.MatchedRegID] = t;
  });
  const pool = [];
  const add = (r, n, kind) => { for (let i = 0; i < n; i++) pool.push({ name: r.Name, email: r.Email, regId: r.RegID, state: r.State, kind }); };
  // 1 ticket per paid entry
  Object.keys(paidBy).forEach((id) => { const r = regs[id]; if (r) add(r, Math.min(paidBy[id], Number(r.Entries)), 'entry'); });
  // 1 ticket per NEW player referred who paid by the deadline (referrer must have a paid entry too)
  const refCount = {};
  Object.keys(firstPaid).forEach((id) => {
    const r = regs[id];
    if (!r || r.NewPlayer !== true || !r.Referrer) return;
    const ref = resolveReferrer_(r.Referrer, regs, byBase);
    if (!ref || ref.BaseEmail === r.BaseEmail || !paidBy[ref.RegID]) return;
    refCount[ref.RegID] = (refCount[ref.RegID] || 0) + 1;
  });
  Object.keys(refCount).forEach((id) => add(regs[id], Math.min(refCount[id], REFERRAL_CAP), 'referral'));
  // no-purchase free tickets: one per person for each drawing entered, carried forward like the rest
  const seen = new Set(), order = DRAWINGS.map((x) => x.id), upto = order.indexOf(d.id);
  rows_('free').filter((f) => order.indexOf(f.Drawing) >= 0 && order.indexOf(f.Drawing) <= upto && new Date(f.Submitted) <= dl).forEach((f) => {
    const k = f.Drawing + '|' + f.BaseEmail;
    if (seen.has(k)) return; seen.add(k);
    pool.push({ name: f.Name, email: f.Email, regId: 'FREE', state: '', kind: 'free' });
  });
  return pool;
}

/** A referrer can be given as a share-link code (RegID) or as their email */
function resolveReferrer_(ref, regs, byBase) {
  ref = String(ref || '').trim();
  const m = ref.toUpperCase().match(/TPC\d{4}-[0-9A-F]{6}/);
  if (m && regs[m[0]]) return regs[m[0]];
  if (validEmail_(ref.toLowerCase())) { const l = byBase[baseEmail_(ref)]; if (l && l.length) return l.find((r) => Number(r.PaidEntries) > 0) || l[0]; }
  return null;
}

/** Base emails of everyone who has ever played — paste into a tab named PastPlayers, column A */
function pastPlayers_() {
  const c = CacheService.getScriptCache(), hit = c.get('past');
  if (hit) return new Set(JSON.parse(hit));
  const sh = SpreadsheetApp.getActive().getSheetByName('PastPlayers');
  const list = sh ? sh.getDataRange().getValues().map((r) => baseEmail_(r[0])).filter((e) => e.indexOf('@') > 0) : [];
  if (JSON.stringify(list).length < 90000) c.put('past', JSON.stringify(list), 3600);
  return new Set(list);
}

function freeEntry_(p) {
  const d = DRAWINGS.find((x) => x.id === p.drawing) || openDrawing_();
  if (!d || new Date() >= new Date(d.deadline)) return json_({ ok: false, error: 'That drawing is closed' });
  const name = String(p.name || '').trim().slice(0, 80), email = String(p.email || '').trim().toLowerCase();
  if (!name || !validEmail_(email)) return json_({ ok: false, error: 'Please enter your name and a valid email' });
  const base = baseEmail_(email);
  if (rows_('free').some((f) => f.Drawing === d.id && f.BaseEmail === base)) return json_({ ok: false, error: 'You already have a free ticket for this drawing' });
  sh_('free').appendRow([new Date(), d.id, name, email, base]);
  mcUpsert_(email, name, [CFG.season + ' Free entry']);
  CacheService.getScriptCache().remove('stats');
  return json_({ ok: true });
}

function drawWinner_(id) {
  const d = DRAWINGS.find((x) => x.id === id);
  if (P.getProperty('WIN_' + id)) return JSON.parse(P.getProperty('WIN_' + id));   // never draws twice
  processLeagueSafe();                      // catch payments right up to the deadline first
  const lock = LockService.getScriptLock();
  lock.waitLock(60000);
  try {
    if (P.getProperty('WIN_' + id)) return JSON.parse(P.getProperty('WIN_' + id));
    const pool = ticketPool_(d);
    if (!pool.length) { sendMail_(CFG.admin, d.name + ' Drawing: no tickets', 'Nothing to draw.'); return null; }
    const idx = parseInt(Utilities.getUuid().replace(/-/g, '').slice(0, 12), 16) % pool.length;
    const w = pool[idx];
    const parts = String(w.name).trim().split(/\s+/);
    const display = parts[0] + (parts.length > 1 ? ' ' + parts[parts.length - 1][0] + '.' : '') + (w.state ? ' (' + w.state + ')' : '');
    const result = { display, tickets: pool.length, drawnAt: new Date().toISOString() };
    P.setProperty('WIN_' + id, JSON.stringify(result));
    CacheService.getScriptCache().remove('stats');
    const log = SpreadsheetApp.getActive().getSheetByName('Drawing') || SpreadsheetApp.getActive().insertSheet('Drawing');
    if (log.getLastRow() === 0) log.appendRow(['Drawing', 'DrawnAt', 'Tickets', 'Ticket#', 'Name', 'Email', 'RegID']);
    log.appendRow([d.name, new Date(), pool.length, idx + 1, w.name, w.email, w.regId]);
    const lc = id === 'LC';
    sendMail_({
      to: w.email, cc: CFG.admin, name: 'The Playoff Challenge',
      subject: 'You won the ' + d.name + ' Drawing!',
      body: 'Hi ' + parts[0] + ',\n\nYour ticket was drawn out of ' + pool.length + ' in the Playoff Challenge ' + d.name + ' Drawing. You’ve won a free entry!\n\n' +
        'Reply and tell us which you’d like:\n  1) a refund of one entry fee you already paid, or\n  2) a free extra team (up to the 5-team limit) — send its team name and a unique email.\n\n' +
        (lc ? 'Wild Card lineups lock at the first kickoff TODAY, so if you want the extra team, reply as soon as you can.\n\n' : '') +
        'Congrats!\n— The Playoff Challenge\n' + CFG.siteUrl,
    });
    return result;
  } finally {
    lock.releaseLock();
  }
}

/* ================================================================== */
/* 6. PLAYER API — sign in by email link, list my teams, set lineups   */
/* ================================================================== */
/*
 * Players never need a MyFantasyLeague account. They sign in here with the email they
 * registered with, pick a lineup on the site, and this script submits it to MFL using the
 * commissioner connection (MFL's own API: import TYPE=lineup with FRANCHISE_ID).
 * MFL still enforces the lock and the one-start-per-player rule. Every submission is logged
 * in the Lineups tab and the player gets an emailed receipt.
 *
 * Script properties needed: MFL_HOST (e.g. www43.myfantasyleague.com), MFL_LEAGUE_ID,
 * MFL_YEAR (2026), MFL_USER and MFL_PASS (the commissioner login).
 */

// Playoff rounds = MFL weeks. Keep the lock times in sync with `weeks` in site/assets/config.js.
const PLAYOFF_WEEKS = [
  { round: 'Wild Card', mflWeek: 19, lock: '2027-01-16T16:30:00-05:00' },
  { round: 'Divisional', mflWeek: 20, lock: '2027-01-23T16:30:00-05:00' },
  { round: 'Conference', mflWeek: 21, lock: '2027-01-31T15:00:00-05:00' },
  { round: 'Super Bowl', mflWeek: 22, lock: '2027-02-14T18:30:00-05:00' },
];
// TEST MODE: Script property TEST_WEEKS (JSON list like the one above) replaces the playoff weeks,
// e.g. [{"round":"Test Week 15","mflWeek":15,"lock":"2026-12-13T13:00:00-05:00"}]. Delete it before launch.
const WEEKS = (() => {
  try { const t = P.getProperty('TEST_WEEKS'); if (t) { const w = JSON.parse(t); if (Array.isArray(w) && w.length) return w; } } catch (e) {}
  return PLAYOFF_WEEKS;
})();
// The lock is enforced HERE, not left to MFL: MFL lets the commissioner connection change lineups
// at any time, so every rule players must follow is checked by this script before anything is sent.
// Lock = the earlier of the configured time and MFL's first kickoff of that week.
function lockOf_(w) {
  const k = firstKickoff_(w.mflWeek);
  const cfg = new Date(w.lock).getTime();
  return new Date(k ? Math.min(k, cfg) : cfg);
}
const openWeek_ = () => {
  const w = WEEKS.find((x) => new Date() < lockOf_(x));
  return w ? Object.assign({}, w, { lock: lockOf_(w).toISOString() }) : null;
};
const ROSTER_MAX = { QB: 1, RB: 3, WR: 4, TE: 2, Def: 1 };   // 9 starters: 1 QB, 2 RB, 3 WR, 1 TE, 1 FLEX, 1 DEF
// Settings are cleaned so a stray space, comma, "https://" or trailing slash can't break MFL calls
const clean_ = (v) => String(v || '').trim().replace(/^https?:\/\//i, '').replace(/,/g, '.').replace(/\/.*$/, '');
const MFL = {
  host: clean_(P.getProperty('MFL_HOST')) || 'api.myfantasyleague.com',
  league: String(P.getProperty('MFL_LEAGUE_ID') || '').replace(/\D/g, ''),
  year: String(P.getProperty('MFL_YEAR') || '2026').replace(/\D/g, '') || '2026',
  ua: 'ThePlayoffChallenge/1.0 (thepffl2002@gmail.com)',
};

const PLAYER_API = {
  /** Step 1: email me a sign-in link (always answers ok, so it never reveals who is registered) */
  login(p) {
    const email = String(p.email || '').trim().toLowerCase();
    if (!validEmail_(email)) return { ok: false, error: 'Please enter a valid email' };
    const base = baseEmail_(email), cache = CacheService.getScriptCache();
    const n = Number(cache.get('lr_' + base) || 0);
    if (n >= 5) return { ok: true };                                   // quietly rate-limit
    cache.put('lr_' + base, String(n + 1), 900);
    const regs = rows_('reg').filter((r) => r.BaseEmail === base && r.Status !== 'Removed');
    if (!regs.length) return { ok: true };
    const token = Utilities.getUuid().replace(/-/g, '');
    cache.put('lt_' + token, regs[0].Email, 1800);                     // link good for 30 minutes
    // 6-digit code too: typed on the page they started from, so it works even when the email
    // app opens links in its own browser
    const code = String(100000 + Math.floor(parseInt(Utilities.getUuid().replace(/-/g, '').slice(0, 8), 16) % 900000));
    cache.put('lc_' + base, JSON.stringify({ code, email: regs[0].Email, tries: 0 }), 1800);
    const link = CFG.siteUrl + '/myteams.html#login=' + token;
    sendMail_({
      to: regs[0].Email, name: 'The Playoff Challenge',
      subject: 'Your sign-in code: ' + code,
      body: 'Your Playoff Challenge sign-in code is:\n\n    ' + code + '\n\nType it on the page where you asked for it. Or tap this link:\n' + link +
        '\n\nBoth work once and expire in 30 minutes. If you didn’t ask for this, ignore this email.\n— The Playoff Challenge',
    });
    return { ok: true };
  },

  /** Step 2: trade the emailed link for a session that stays signed in on this device */
  verify(p) {
    const cache = CacheService.getScriptCache();
    let email = null;
    if (p.code) {                                                        // 6-digit code typed on the page
      const k = 'lc_' + baseEmail_(p.email), rec = JSON.parse(cache.get(k) || 'null');
      if (!rec) return { ok: false, error: 'That code has expired. Request a new one.' };
      if (rec.tries >= 5) { cache.remove(k); return { ok: false, error: 'Too many tries. Request a new code.' }; }
      if (String(p.code).replace(/\D/g, '') !== rec.code) { rec.tries++; cache.put(k, JSON.stringify(rec), 1800); return { ok: false, error: 'That code isn’t right. Check the latest email.' }; }
      cache.remove(k); email = rec.email;
    } else {
      email = cache.get('lt_' + String(p.token || ''));
      if (!email) return { ok: false, error: 'That sign-in link has expired or was already used. Request a new one.' };
      cache.remove('lt_' + p.token);
    }
    const session = Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '');
    sh_('sessions').appendRow([session, email, new Date(), new Date()]);
    cache.put('s_' + session, email, 21600);
    return { ok: true, session, email };
  },

  /** My teams + the lineup saved for each this week */
  teams(p) {
    const email = sessionEmail_(p.session);
    const wk = openWeek_();
    return { ok: true, email, week: wk, teams: myTeams_(email, wk) };
  },

  /** Rename one of my teams (until the Wild Card lock). Renames the MFL franchise too if it exists. */
  rename(p) {
    const email = sessionEmail_(p.session);
    if (new Date() >= regClose_()) return { ok: false, error: 'Team names are locked now that the Wild Card round has kicked off.' };
    const name = String(p.name || '').trim().replace(/\s+/g, ' ').slice(0, 32);
    if (!name) return { ok: false, error: 'Type a team name.' };
    const lock = LockService.getScriptLock(); lock.waitLock(20000);
    try {
      const base = baseEmail_(email);
      const mine = {}; rows_('reg').filter((r) => r.BaseEmail === base && r.Status !== 'Removed').forEach((r) => (mine[r.RegID] = 1));
      const teams = rows_('teams');
      const t = teams.find((x) => mine[x.RegID] && x.RegID + '#' + x.TeamNo === String(p.key));
      if (!t) return { ok: false, error: 'Team not found. Sign in again.' };
      if (String(t.TeamName).trim() === name) return { ok: true, name };
      if (teams.some((x) => x !== t && String(x.TeamName).trim().toLowerCase() === name.toLowerCase()))
        return { ok: false, error: '“' + name + '” is taken. Pick another name.' };
      if (t.MFL_FID) {
        const fid = ('000' + t.MFL_FID).slice(-4);
        const res = mflImport_({ TYPE: 'franchises', OVERLAY: '1', DATA: '<franchises><franchise id="' + fid + '" name="' + xmlEsc_(name) + '"/></franchises>' });
        if (!res.ok) return { ok: false, error: 'MyFantasyLeague didn’t take the new name (' + res.error + '). Try again in a minute.' };
        CacheService.getScriptCache().remove('mflLeague');
      }
      set_('teams', t._row, 'Notes', [t.Notes, 'renamed from ' + t.TeamName].filter(String).join('; '));
      set_('teams', t._row, 'TeamName', name);
      try { const r = rows_('reg').find((x) => x.RegID === t.RegID); mcUpsert_(r.Email, r.Name, []); } catch (e) { /* Mailchimp is best effort */ }
      return { ok: true, name };
    } finally { lock.releaseLock(); }
  },

  /** Save a lineup: validate, send to MFL, log, email a receipt */
  lineup(p) {
    const email = sessionEmail_(p.session);
    const wk = openWeek_();
    if (!wk) return { ok: false, error: 'The contest is over — no lineups to set.' };
    if (Number(p.week) !== wk.mflWeek) return { ok: false, error: 'Lineups for that week are locked. The ' + wk.round + ' lineup is open now.' };
    const team = myTeams_(email, wk).find((t) => t.fid === String(p.fid || ''));
    if (!team) return { ok: false, error: 'That team isn’t on your account.' };
    if (!team.ready) return { ok: false, error: 'This team isn’t set up on MFL yet — check back shortly.' };
    const starters = (p.starters || []).map(String).filter((x) => /^\d{4,5}$/.test(x));
    if (new Set(starters).size !== starters.length) return { ok: false, error: 'A player is in your lineup twice.' };
    if (!starters.length) return { ok: false, error: 'Pick at least one player.' };
    if (starters.length > 9) return { ok: false, error: 'Too many players — 9 at most.' };   // partial lineups are fine
    const bad = checkLineup_(team.fid, wk, starters);
    if (bad) return { ok: false, error: bad };
    if (new Date() >= new Date(wk.lock)) return { ok: false, error: 'Lineups locked at kickoff.' };   // re-check right before sending
    let res = mflImportLineup_(team.fid, wk.mflWeek, starters);
    if (res.ok && mflVerifyLineup_(team.fid, wk.mflWeek, starters) === false &&   // read it back: MFL must show exactly these starters
        (Utilities.sleep(2000), mflVerifyLineup_(team.fid, wk.mflWeek, starters)) === false)   // one retry, in case MFL is a moment behind
      res = { ok: false, error: 'it accepted the save but shows a different lineup. Please try again.' };
    const names = (p.names || []).slice(0, 9).map((x) => String(x).slice(0, 40));
    sh_('lineups').appendRow([new Date(), email, team.regId, team.fid, team.name, wk.mflWeek, starters.join(','), names.join(', '), res.ok ? 'OK' : res.error]);
    if (!res.ok) return { ok: false, error: 'MyFantasyLeague didn’t accept that lineup: ' + res.error };
    const when = Utilities.formatDate(new Date(), 'America/New_York', "EEE MMM d, h:mm:ss a 'ET'");
    // one receipt per team per 10 minutes, so quick tweaks don't flood inboxes (every save is still logged)
    const rk = 'rc_' + team.fid + '_' + wk.mflWeek, cache = CacheService.getScriptCache();
    if (cache.get(rk)) {                       // a receipt just went out: queue one with the final lineup
      const pend = JSON.parse(cache.get('pend') || '{}');
      pend[rk] = { to: email, team: team.name, round: wk.round, lock: wk.lock, names, starters, when };
      cache.put('pend', JSON.stringify(pend), 21600);
      return { ok: true, savedAt: new Date().toISOString(), team: team.name, round: wk.round, receipt: 'soon' };
    }
    cache.put(rk, '1', 600);
    sendReceipt_({ to: email, team: team.name, round: wk.round, lock: wk.lock, names, starters, when });
    return { ok: true, savedAt: new Date().toISOString(), team: team.name, round: wk.round };
  },
  /* ---- Group leaderboards ---- */
  groups(p) { return { ok: true, groups: myGroups_(sessionEmail_(p.session)) }; },
  groupCreate(p) {
    const email = sessionEmail_(p.session), base = baseEmail_(email);
    const name = String(p.name || '').replace(/\s+/g, ' ').trim().slice(0, 40);
    if (name.length < 3) return { ok: false, error: 'Give your group a name (at least 3 letters).' };
    return withLock_(() => {
      if (rows_('groups').filter((g) => g.OwnerEmail === base).length >= 10) return { ok: false, error: 'You can start up to 10 groups.' };
      const have = new Set(rows_('groups').map((g) => g.Code));
      let code; do { code = groupCode_(); } while (have.has(code));
      sh_('groups').appendRow([code, name, base, new Date()]);
      setGroupTeams_(code, email, p.keys);
      return { ok: true, code, groups: myGroups_(email) };
    });
  },
  groupJoin(p) {
    const email = sessionEmail_(p.session);
    const code = String(p.code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    const g = rows_('groups').find((x) => x.Code === code);
    if (!g) return { ok: false, error: 'No group has that code. Check it and try again.' };
    return withLock_(() => { setGroupTeams_(code, email, p.keys, true); return { ok: true, code, name: g.Name, groups: myGroups_(email) }; });
  },
  groupSet(p) {                                // choose which of my teams are in a group (none = leave it)
    const email = sessionEmail_(p.session);
    const code = String(p.code || '').toUpperCase();
    if (!rows_('groups').some((x) => x.Code === code)) return { ok: false, error: 'That group no longer exists.' };
    return withLock_(() => { setGroupTeams_(code, email, p.keys || []); return { ok: true, groups: myGroups_(email) }; });
  },
  logout(p) {
    CacheService.getScriptCache().remove('s_' + String(p.session || ''));
    const r = rows_('sessions').find((x) => x.Session === p.session);
    if (r) set_('sessions', r._row, 'Email', '(signed out)');
    return { ok: true };
  },
};

function sessionEmail_(session) {
  session = String(session || '');
  if (session.length < 40) throw new Error('Please sign in again.');
  const cache = CacheService.getScriptCache();
  const hit = cache.get('s_' + session);
  if (hit) return hit;
  const r = rows_('sessions').find((x) => x.Session === session);
  if (!r || !validEmail_(String(r.Email)) || Date.now() - new Date(r.Created).getTime() > 60 * 864e5) throw new Error('Please sign in again.');
  cache.put('s_' + session, r.Email, 21600);
  return r.Email;
}

/* ---- Group leaderboard helpers ---- */
function withLock_(fn) {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try { return fn(); } finally { lock.releaseLock(); }
}
function groupCode_() {                         // 6 characters, no look-alikes (0/O, 1/I/L)
  const A = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  let c = ''; for (let i = 0; i < 6; i++) c += A[Math.floor(Math.random() * A.length)];
  return c;
}
/** Put exactly `keys` (team keys owned by this email) in the group; `addOnly` keeps teams already in */
function setGroupTeams_(code, email, keys, addOnly) {
  const base = baseEmail_(email);
  const mine = myTeams_(email, null).map((t) => t.key);
  const want = new Set((keys == null ? mine : keys).map(String).filter((k) => mine.includes(k)));
  const rows = rows_('gmembers').filter((m) => m.Code === code && mine.includes(String(m.TeamKey)));
  const have = new Set(rows.map((m) => String(m.TeamKey)));
  if (!addOnly) rows.filter((m) => !want.has(String(m.TeamKey))).map((m) => m._row).sort((a, b) => b - a)
    .forEach((r) => sh_('gmembers').deleteRow(r));
  want.forEach((k) => { if (!have.has(k)) sh_('gmembers').appendRow([code, k, base, new Date()]); });
  CacheService.getScriptCache().remove('grp_' + code);
}
function myGroups_(email) {
  const mine = myTeams_(email, null).map((t) => t.key);
  const members = rows_('gmembers');
  const codes = [...new Set(members.filter((m) => mine.includes(String(m.TeamKey))).map((m) => m.Code))];
  const base = baseEmail_(email);
  return rows_('groups').filter((g) => codes.includes(g.Code) || g.OwnerEmail === base).map((g) => {
    const inG = members.filter((m) => m.Code === g.Code);
    return { code: g.Code, name: g.Name, owner: g.OwnerEmail === base,
      teams: new Set(inG.map((m) => String(m.TeamKey))).size,
      keys: inG.map((m) => String(m.TeamKey)).filter((k) => mine.includes(k)) };
  });
}
/** Public: a group's name and its teams' MFL franchise ids (team names are public on Standings anyway) */
function groupPublic_(code) {
  code = String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  const cache = CacheService.getScriptCache(), hit = cache.get('grp_' + code);
  if (hit) return JSON.parse(hit);
  const g = rows_('groups').find((x) => x.Code === code);
  if (!g) return { ok: false, error: 'No group with that code.' };
  const keys = new Set(rows_('gmembers').filter((m) => m.Code === code).map((m) => String(m.TeamKey)));
  const teams = rows_('teams').filter((t) => keys.has(t.RegID + '#' + t.TeamNo))
    .map((t) => ({ name: t.TeamName, fid: t.MFL_FID ? ('000' + t.MFL_FID).slice(-4) : '' }));
  const out = { ok: true, code, name: g.Name, teams };
  cache.put('grp_' + code, JSON.stringify(out), 120);
  return out;
}

function myTeams_(email, wk) {
  const base = baseEmail_(email);
  const regs = {};
  rows_('reg').filter((r) => r.BaseEmail === base && r.Status !== 'Removed').forEach((r) => (regs[r.RegID] = r));
  const saved = {};
  if (wk) rows_('lineups').filter((l) => Number(l.Week) === wk.mflWeek && l.MFLResult === 'OK')
    .forEach((l) => (saved[String(l.FID)] = { starters: String(l.Starters).split(',').filter(String), at: l.Submitted }));
  return rows_('teams').filter((t) => regs[t.RegID]).sort((a, b) => a.TeamNo - b.TeamNo).map((t) => {
    const fid = t.MFL_FID ? ('000' + t.MFL_FID).slice(-4) : '';
    return { regId: t.RegID, teamNo: t.TeamNo, key: t.RegID + '#' + t.TeamNo, name: t.TeamName, paid: t.Paid === true, fid, ready: t.Paid === true && !!fid,
      saved: fid && saved[fid] ? saved[fid] : null };
  });
}

/* ---- MyFantasyLeague connection (commissioner login, cached) ---- */
function mflCookie_(fresh) {
  const cache = CacheService.getScriptCache();
  if (!fresh) { const c = cache.get('mflcookie'); if (c) return c; }
  const user = P.getProperty('MFL_USER'), pass = P.getProperty('MFL_PASS');
  if (!user || !pass) throw new Error('MFL login not configured');
  const url = 'https://api.myfantasyleague.com/' + MFL.year + '/login?USERNAME=' + encodeURIComponent(user) +
    '&PASSWORD=' + encodeURIComponent(pass) + '&XML=1';
  const r = UrlFetchApp.fetch(url, { muteHttpExceptions: true, followRedirects: true, headers: { 'User-Agent': MFL.ua } });
  const body = r.getContentText();
  let m = body.match(/MFL_USER_ID="([^"]+)"/) || body.match(/cookie_value="([^"]+)"/);
  if (!m) {
    const sc = [].concat(r.getAllHeaders()['Set-Cookie'] || []).join(';');
    m = sc.match(/MFL_USER_ID=([^;]+)/);
  }
  if (!m) throw new Error('MFL login failed');
  cache.put('mflcookie', m[1], 21600);
  return m[1];
}

function mflImportLineup_(fid, week, starters) {
  if (!MFL.league) return { ok: false, error: 'league not configured' };
  const send = (cookie) => UrlFetchApp.fetch('https://' + MFL.host + '/' + MFL.year + '/import', {
    method: 'post', muteHttpExceptions: true, followRedirects: true,
    headers: { 'User-Agent': MFL.ua, Cookie: 'MFL_USER_ID=' + cookie },
    payload: { TYPE: 'lineup', L: MFL.league, W: String(week), STARTERS: starters.join(','), FRANCHISE_ID: fid, XML: '1' },
  });
  let r = send(mflCookie_(false));
  let t = r.getContentText();
  if (/login|not.*(authorized|logged)|cookie/i.test(t) && !/<status>\s*OK/i.test(t)) { r = send(mflCookie_(true)); t = r.getContentText(); }
  if (r.getResponseCode() === 200 && /<status>\s*OK\s*<\/status>|"status"\s*:\s*"OK"/i.test(t)) return { ok: true };
  const raw = (t.match(/<error[^>]*>([\s\S]*?)<\/error>/i) || [])[1] || t;
  const err = raw.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').replace(/<br\s*\/?>/gi, '; ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 200);
  return { ok: false, error: err || ('HTTP ' + r.getResponseCode()) };
}


/* ---- Contest rules, enforced before anything reaches MFL ---- */
function checkLineup_(fid, wk, starters) {
  const info = playerInfo_(starters);
  const playing = teamsPlaying_(wk.mflWeek);
  const count = {};
  for (const id of starters) {
    const p = info[id];
    if (!p) return 'Unknown player ' + id + '.';
    if (!ROSTER_MAX[p.pos]) return p.name + ' isn’t an eligible position.';
    if (playing && !playing[p.team]) return p.name + '’s team isn’t playing this week.';
    count[p.pos] = (count[p.pos] || 0) + 1;
  }
  for (const pos in count) if (count[pos] > ROSTER_MAX[pos]) return 'Too many at ' + pos + ' (max ' + ROSTER_MAX[pos] + ').';
  const flex = Math.max(0, (count.RB || 0) - 2) + Math.max(0, (count.WR || 0) - 3) + Math.max(0, (count.TE || 0) - 1);
  if (flex > 1) return 'Only one FLEX spot: too many RB/WR/TE.';
  const used = usedBefore_(fid, wk.mflWeek);
  const again = starters.filter((id) => used[id]);
  if (again.length) return (info[again[0]] ? info[again[0]].name : again[0]) + ' was already used in week ' + used[again[0]] + '.';
  return null;
}

/** Players this team started in earlier weeks, from the last accepted lineup of each week */
function usedBefore_(fid, week) {
  const last = {};
  rows_('lineups').filter((l) => String(l.FID) === fid && Number(l.Week) < week && l.MFLResult === 'OK')
    .forEach((l) => (last[l.Week] = String(l.Starters).split(',').filter(String)));
  const used = {};
  Object.keys(last).forEach((w) => last[w].forEach((id) => (used[id] = w)));
  return used;
}

function mflExport_(type, params, ttl) {
  const q = Object.keys(params).map((k) => k + '=' + encodeURIComponent(params[k])).join('&');
  const key = 'x_' + type + '_' + q;
  const cache = CacheService.getScriptCache();
  const hit = cache.get(key);
  if (hit) return JSON.parse(hit);
  // League-wide data (players, NFL schedule, injuries) is only served by api.myfantasyleague.com;
  // league data (anything with L=) is served by the league's own server.
  const host = params.L ? MFL.host : 'api.myfantasyleague.com';
  const r = UrlFetchApp.fetch('https://' + host + '/' + MFL.year + '/export?TYPE=' + type + '&JSON=1&' + q,
    { muteHttpExceptions: true, headers: { 'User-Agent': MFL.ua } });
  if (r.getResponseCode() !== 200) return null;
  const txt = r.getContentText();
  if (/"error"/.test(txt.slice(0, 300))) return null;   // never cache an MFL error reply
  if (txt.length < 95000) cache.put(key, txt, ttl);
  return JSON.parse(txt);
}
const list_ = (x) => (x == null ? [] : Array.isArray(x) ? x : [x]);

function firstKickoff_(week) {
  try {
    const d = mflExport_('nflSchedule', { W: String(week) }, 3600);
    const ks = list_(d && d.nflSchedule && d.nflSchedule.matchup).map((m) => Number(m.kickoff) * 1000).filter((k) => k > 0);
    return ks.length ? Math.min.apply(null, ks) : null;
  } catch (e) { return null; }
}
function teamsPlaying_(week) {
  try {
    const d = mflExport_('nflSchedule', { W: String(week) }, 3600);
    const t = {};
    list_(d && d.nflSchedule && d.nflSchedule.matchup).forEach((m) => list_(m.team).forEach((x) => (t[x.id] = true)));
    return Object.keys(t).length ? t : null;
  } catch (e) { return null; }
}
function playerInfo_(ids) {
  const d = mflExport_('players', { PLAYERS: ids.slice().sort().join(',') }, 21600);
  const out = {};
  list_(d && d.players && d.players.player).forEach((p) => {
    const pos = p.position === 'DEF' ? 'Def' : p.position;   // not TMDL: that's a different unit
    const nm = String(p.name || '').split(', ');
    out[p.id] = { name: nm.length > 1 ? nm[1] + ' ' + nm[0] : nm[0], pos, team: p.team };
  });
  return out;
}


/* ================================================================== */
/* Email sending — Brevo (free tier ~300/day) with Gmail as fallback    */
/* ================================================================== */
/*
 * A regular Gmail account can only send to 100 recipients a day from a script, which a busy lock day
 * would exceed. Set BREVO_KEY (API key) and SENDER_EMAIL (a sender verified in Brevo, ideally
 * on your own domain) in Script properties and every email goes through Brevo instead.
 * Without them it falls back to Gmail, and warns you once when the daily quota runs low.
 */
function sendMail_(a, subject, body) {
  const m = typeof a === 'object' ? a : { to: a, subject, body };
  const key = P.getProperty('BREVO_KEY'), from = P.getProperty('SENDER_EMAIL');
  if (key && from) {
    try {
      const r = UrlFetchApp.fetch('https://api.brevo.com/v3/smtp/email', {
        method: 'post', contentType: 'application/json', muteHttpExceptions: true,
        headers: { 'api-key': key, accept: 'application/json' },
        payload: JSON.stringify({
          sender: { email: from, name: m.name || 'The Playoff Challenge' },
          to: [{ email: m.to }], cc: m.cc ? [{ email: m.cc }] : undefined,
          replyTo: { email: P.getProperty('REPLY_TO') || CFG.admin },
          subject: m.subject, textContent: m.body, headers: m.headers || undefined,
        }),
      });
      if (r.getResponseCode() < 300) return true;
      console.warn('Brevo ' + r.getResponseCode() + ' ' + r.getContentText());
    } catch (e) { console.warn('Brevo failed', e); }
  }
  const left = MailApp.getRemainingDailyQuota();
  if (left <= 1) { console.error('Email quota exhausted, not sent: ' + m.subject + ' → ' + m.to); return false; }
  if (left === 15 && !CacheService.getScriptCache().get('quotaWarn')) {
    CacheService.getScriptCache().put('quotaWarn', '1', 21600);
    MailApp.sendEmail(CFG.admin, 'Playoff Challenge: email quota almost used up', 'Only 15 emails left today on the Gmail fallback. Set BREVO_KEY and SENDER_EMAIL in Script properties to remove the limit.');
  }
  MailApp.sendEmail(m);
  return true;
}

function sendReceipt_(r) {
  sendMail_({
    to: r.to, name: 'The Playoff Challenge',
    subject: 'Lineup saved: ' + r.team + ' — ' + r.round,
    body: 'Your ' + r.round + ' lineup for ' + r.team + ' was accepted by MyFantasyLeague at ' + r.when + ':\n\n' +
      (r.names.length ? r.names.map((n) => '  • ' + n).join('\n') : r.starters.join(', ')) +
      '\n\nYou can change it until ' + Utilities.formatDate(new Date(r.lock), 'America/New_York', "EEE MMM d 'at' h:mm a 'ET'") +
      '. Lineups stay hidden from everyone else until then.\n\nManage your teams: ' + CFG.siteUrl + '/myteams.html\n— The Playoff Challenge',
  });
}
/** Send the queued "final lineup" receipts (runs every 10 minutes with the payment check) */
function flushReceipts_() {
  const cache = CacheService.getScriptCache();
  const pend = JSON.parse(cache.get('pend') || '{}');
  const keys = Object.keys(pend); if (!keys.length) return;
  const left = {};
  keys.forEach((k) => { if (cache.get(k)) left[k] = pend[k]; else { sendReceipt_(pend[k]); cache.put(k, '1', 600); } });
  cache.put('pend', JSON.stringify(left), 21600);
}


/* ================================================================== */
/* One source of truth for dates: the website reads them from here      */
/* ================================================================== */
function publicConfig_() {
  return {
    weeks: WEEKS.map((w) => ({ round: w.round, mflWeek: w.mflWeek, lock: lockOf_(w).toISOString() })),
    drawings: DRAWINGS.map((d) => ({ id: d.id, deadline: d.deadline, drawAt: d.drawAt })),
    referralCap: REFERRAL_CAP,
  };
}

/* ================================================================== */
/* Lineup reminder: about 3 hours before each lock (hourly job)         */
/* ================================================================== */
/** True in the last few days before the Wild Card lock (registration's final stretch). */
function kickoffSoon_() {
  const wk = openWeek_();
  return !!wk && /wild/i.test(String(wk.round)) && new Date(wk.lock).getTime() - Date.now() < 4 * 864e5;
}

/**
 * Registered but not (fully) paid: at most 3 friendly nudges, then stop.
 * 1) a day after registering  2) four days after (and 2+ days after the first)
 * 3) the day before registration closes. Only sent 8 AM to 9 PM Eastern.
 */
function remindUnpaid_() {
  const close = regClose_();
  const now = Date.now();
  if (!(close > now)) return;
  const hourET = Number(Utilities.formatDate(new Date(), 'America/New_York', 'H'));
  if (hourET < 8 || hourET >= 21) return;
  const H = 36e5;
  rows_('reg').forEach((r) => {
    const owed = Number(r.Entries || 0) - Number(r.PaidEntries || 0);
    if (owed <= 0 || r.Status === 'Removed' || !r.Email) return;
    const key = 'payrem_' + r.RegID;
    const st = JSON.parse(P.getProperty(key) || '{"n":0,"t":0}');
    if (st.n >= 3) return;
    const age = (now - new Date(r.Submitted).getTime()) / H, since = (now - st.t) / H, left = (close - now) / H;
    const due = (st.n === 0 && age >= 24) || (st.n === 1 && age >= 96 && since >= 48) || (left <= 30 && since >= 20 && age >= 6);
    if (!due) return;
    const d = openDrawing_();
    sendMail_({
      to: r.Email, name: 'The Playoff Challenge',
      subject: owed === Number(r.Entries) ? (owed === 1 ? 'Your Playoff Challenge team isn’t paid yet' : 'Your Playoff Challenge teams aren’t paid yet') : 'You still have ' + owed + ' unpaid entr' + (owed === 1 ? 'y' : 'ies'),
      body: 'Hi ' + String(r.Name).split(' ')[0] + ',\n\nYou registered for The Playoff Challenge, but ' +
        (owed === 1 ? 'one entry hasn’t' : owed + ' entries haven’t') + ' been paid yet, so ' + (owed === 1 ? 'that team isn’t' : 'those teams aren’t') + ' in the contest.\n\n' +
        'Pay $' + CFG.fee * owed + ' plus LeagueSafe’s small fee here:\n' + (P.getProperty('LEAGUESAFE_URL') || 'https://www.leaguesafe.com/join/4490004') + '\n\n' +
        'Use the same name you registered with (' + r.Name + ') and it’s matched automatically within minutes.\n\n' +
        (d ? 'Pay by ' + fmtET_(d.deadline) + ' and each entry is a ticket in the ' + d.name + ' Drawing.\n\n' : '') +
        'Registration closes ' + fmtET_(close) + '.\n\nAlready paid under a different name? Just reply to this email and we’ll match it.\n\nThe Playoff Challenge',
    });
    P.setProperty(key, JSON.stringify({ n: st.n + 1, t: now }));
  });
}

function remindLineups() {
  try { remindUnpaid_(); } catch (e) { console.warn('remindUnpaid_', e); }
  const wk = openWeek_(); if (!wk) return;
  const hours = (new Date(wk.lock).getTime() - Date.now()) / 36e5;
  const which = hours <= 3 ? '3' : null;          // one reminder only, about 3 hours before lock
  if (!which || hours <= 0) return;
  const flag = 'rem' + which + '_' + wk.mflWeek;
  if (P.getProperty(flag)) return;
  P.setProperty(flag, new Date().toISOString());
  const done = {}, count = {};    // latest saved lineup per team, and how many starters it has
  rows_('lineups').filter((l) => Number(l.Week) === wk.mflWeek && l.MFLResult === 'OK').forEach((l) => {
    done[String(l.FID)] = true; count[String(l.FID)] = String(l.Starters).split(',').filter(String).length; });
  const regs = {}; rows_('reg').filter((r) => r.Status !== 'Removed').forEach((r) => (regs[r.RegID] = r));
  const byEmail = {};
  rows_('teams').forEach((t) => {
    const fid = t.MFL_FID ? ('000' + t.MFL_FID).slice(-4) : '';
    if (t.Paid !== true || !fid || !regs[t.RegID]) return;
    if (done[fid] && count[fid] >= 9) return;           // full lineup: nothing to say
    const em = regs[t.RegID].Email;
    const x = (byEmail[em] = byEmail[em] || { name: regs[t.RegID].Name, teams: [], partial: [] });
    done[fid] ? x.partial.push(t.TeamName + ' (' + count[fid] + ' of 9 filled)') : x.teams.push(t.TeamName);
  });
  const lockTxt = Utilities.formatDate(new Date(wk.lock), 'America/New_York', "EEEE 'at' h:mm a 'ET'");
  let n = 0;
  const testWeek = /^test/i.test(String(wk.round || ''));       // practice weeks: only the commissioner gets reminders
  Object.keys(byEmail).forEach((em) => {
    const x = byEmail[em];
    if (testWeek && baseEmail_(em) !== baseEmail_(CFG.admin) && baseEmail_(em) !== 'jkjt14@gmail.com') return;
    const missing = x.teams.length, part = x.partial.length;
    sendMail_({
      to: em, name: 'The Playoff Challenge',
      subject: '3 hours left: ' + (missing
        ? 'no ' + wk.round + ' lineup yet for ' + (missing === 1 ? x.teams[0] : missing + ' of your teams')
        : wk.round + ' lineup isn’t full for ' + (part === 1 ? x.partial[0].replace(/ \(.*/, '') : part + ' of your teams')),
      body: 'Hi ' + String(x.name).split(' ')[0] + ',\n\n' +
        (missing ? 'No ' + wk.round + ' lineup is saved yet for:\n' + x.teams.map((t) => '  - ' + t).join('\n') + '\n\nA missing lineup scores zero.\n\n' : '') +
        (part ? 'These lineups have empty spots:\n' + x.partial.map((t) => '  - ' + t).join('\n') +
          '\n\nIf you still have eligible players at those positions, fill them in. If you’ve already used everyone at a position, you’re all set.\n\n' : '') +
        'Lineups lock ' + lockTxt + '.\n\nSet them in a minute: ' + CFG.siteUrl + '/myteams.html\nThe Playoff Challenge',
    });
    n++;
  });
  sendMail_(CFG.admin, 'Playoff Challenge: ' + which + 'h lineup reminders sent to ' + n, n + ' people had teams with no ' + wk.round + ' lineup or an incomplete one.');
}


/* ================================================================== */
/* Help desk: first-line auto-replies to emails sent to play@           */
/* ================================================================== */
/*
 * play@theplayoffchallenge.com forwards to this Gmail. Every 10 minutes (with the payment check)
 * new questions get ONE reply: the sender's own registration status (if their email is registered)
 * plus the FAQ answers that match their words. Money disputes, refunds and anything unclear are
 * left for Joel: they get a short "Joel will reply personally" note and the email is starred.
 * The original always stays unread in the inbox, so nothing is hidden from Joel.
 * Turn off by setting Script property HELP_AUTOREPLY = off.
 */
const HELP_TOPICS = [
  { id: 'signin', words: /sign.?in|log.?in|login|code|password|link (?:expired|doesn|didn)|can.?t get in|access my/i,
    text: 'Signing in: go to ' + '{SITE}/myteams.html, enter the email you registered with and tap "Email me a sign-in code". The 6-digit code comes from play@theplayoffchallenge.com within a minute. Check your Promotions tab or spam if you don\'t see it. Codes expire after 30 minutes, so request a new one if it\'s old. There is no password and no MyFantasyLeague account to set up.' },
  { id: 'lineup', words: /lineup|line.?up|roster|start|bench|set my team|pick (?:my )?players|swap|change (?:my )?players/i,
    text: 'Setting lineups: sign in on {SITE}/myteams.html, tap "Set lineup" next to a team, pick a player for each slot and press Save. You get an email receipt. You can change it as often as you like until the lock at the first kickoff of the round. Players you already used are greyed out, since each player can only be started once. After saving one team you can copy the lineup to your other teams.' },
  { id: 'notlive', words: /week 16|not (?:live|showing|there)|can.?t see my team|no teams?|when can i|mfl|myfantasyleague|not (?:created|set up)/i,
    text: 'When teams go live: MyFantasyLeague doesn\'t open playoff leagues until after Week 16. Once it does, every paid team is created automatically and you\'ll get an email saying it\'s live. Until then, "Goes live after Week 16" on My Teams is normal.' },
  { id: 'payment', words: /\bpa(?:y|id|ying|yment)\b|leaguesafe|venmo|paypal|credit card|debit|charged?\b|\bfee\b|receipt|confirm/i,
    text: 'Payments: you pay on LeagueSafe ({LS}) with a card, bank e-check, Venmo or PayPal. LeagueSafe adds a small processing fee. LeagueSafe tells us who paid by name, so we match your payment to the name on your LeagueSafe account. That usually takes 10 to 15 minutes, and then you get a "Payment received" email. If your LeagueSafe name is different from the name you registered with, reply with both names and Joel will match it.' },
  { id: 'register', words: /register|sign.?up|join|enter|entry|entries|how (?:do|can) i play|another team|more teams|second team|add a team/i,
    text: 'Entering: register at {SITE}/register.html (team names and your email), then pay on LeagueSafe. It\'s ${FEE} per entry and up to {MAX} teams per person, all under one email and one sign-in. Already registered and want another team? Register again with the same email.' },
  { id: 'rules', words: /rule|scoring|points|ppr|one.?and.?done|use (?:a )?player|tie|tiebreak|flex|defen[cs]e/i,
    text: 'Rules and scoring are at {SITE}/rules.html. In short: a new lineup each playoff round, each player can be started only once, PPR scoring, and your total over all four rounds decides the standings.' },
  { id: 'prizes', words: /prize|payout|pay out|win|winnings|pool|weekly high/i,
    text: 'Prizes: 100% of entry fees are paid out. There\'s a Weekly High Score prize every round, and about the top 10% of final standings get paid. The full table by number of entries is at {SITE}/rules.html. LeagueSafe holds the money until payouts.' },
  { id: 'deadline', words: /deadline|lock|kickoff|close|when does|what time|too late/i,
    text: 'Deadlines: registration and Wild Card lineups lock at the first Wild Card kickoff. Each round locks at that round\'s first kickoff, for every player. Exact times are on {SITE}/rules.html.' },
  { id: 'drawing', words: /drawing|raffle|free entry|ticket|referr?al|refer/i,
    text: 'Free entry drawings: every entry paid by Dec 31 is a ticket in the New Year\'s drawing, and every ticket also counts in the Kickoff drawing on Jan 16. You also get a bonus ticket for each new player who signs up with your personal link and pays (up to 5). Your link is in your registration email. Details: {SITE}/faq.html' },
  { id: 'teamname', words: /team name|rename|change (?:my )?name|wrong name|typo/i,
    text: 'Team names: reply with the new name and which team it replaces, and Joel will change it.' },
];
// Never auto-answer these: Joel replies personally
const HELP_ESCALATE = /refund|chargeback|dispute|scam|fraud|unfair|cheat|lawyer|attorney|complain|furious|angry|ridiculous|never (?:got|received)|missing money|didn.?t get paid|payout (?:is )?late|wrong (?:amount|winner|score)|score (?:is )?wrong|stats? (?:are |is )?wrong|appeal|cancel/i;
const HELP_SKIP_FROM = /leaguesafe\.com|brevo|sendinblue|mailchimp|mcsv\.net|noreply|no-reply|donotreply|mailer-daemon|postmaster|venmo|paypal|myfantasyleague|cloudflare|google\.com|theplayoffchallenge\.com/i;

function answerHelp_() {
  if ((P.getProperty('HELP_AUTOREPLY') || 'on') === 'off') return;
  const log = rows_('help');
  const seen = new Set(log.map((h) => String(h.MsgID)));
  const dayAgo = Date.now() - 864e5;
  const repliedNow = new Set();                   // senders answered earlier in this same run
  const threads = GmailApp.search('to:play@theplayoffchallenge.com newer_than:2d -from:me', 0, 30);
  threads.forEach((th) => th.getMessages().forEach((m) => {
    const id = m.getId();
    if (seen.has(id)) return;
    seen.add(id);
    const fromRaw = m.getFrom() || '', em = (fromRaw.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i) || [''])[0].toLowerCase();
    const subj = m.getSubject() || '', body = helpBody_(m.getPlainBody() || '');
    const logRow = (topics, action) => sh_('help').appendRow([m.getDate(), id, em, subj.slice(0, 120), topics, action]);
    if (!em || em === CFG.admin.toLowerCase() || HELP_SKIP_FROM.test(em)) return logRow('', 'skipped (system sender)');
    if (/auto.?reply|automatic reply|out of (?:the )?office|vacation|away from|undeliver|delivery status|mail delivery/i.test(subj) ||
        /auto-(?:replied|generated)/i.test(m.getHeader('Auto-Submitted') || '') || /bulk|list|junk/i.test(m.getHeader('Precedence') || ''))
      return logRow('', 'skipped (automatic email)');
    const base = baseEmail_(em);
    if (repliedNow.has(base) || log.some((h) => baseEmail_(String(h.From)) === base && /^replied/.test(h.Action) && new Date(h.Received).getTime() > dayAgo)) {
      m.star();
      return logRow('', 'left for Joel (already auto-replied today, starred)');
    }
    repliedNow.add(base);
    const text = subj + '\n' + body;
    const status = helpStatus_(em);
    const ref = { headers: m.getHeader('Message-ID') ? { 'In-Reply-To': m.getHeader('Message-ID'), References: m.getHeader('Message-ID') } : null };
    const first = (status.name || String(fromRaw).replace(/<.*>/, '').replace(/"/g, '').trim() || 'there').split(' ')[0];
    const reSubj = /^re:/i.test(subj) ? subj : 'Re: ' + (subj || 'your question');
    if (HELP_ESCALATE.test(text)) {
      m.star();
      sendMail_({ to: em, name: 'The Playoff Challenge', subject: reSubj, headers: ref.headers,
        body: 'Hi ' + first + ',\n\nThanks for your email. This one needs a personal look, so Joel will reply to you directly, usually within a day.\n\n' +
          (status.text ? 'For reference, here\'s what we have for you:\n' + status.text + '\n\n' : '') + '— The Playoff Challenge' });
      sh_('help').appendRow([m.getDate(), id, em, subj.slice(0, 120), 'escalate', 'replied: Joel will follow up (starred)']);
      return;
    }
    const hits = HELP_TOPICS.filter((t) => t.words.test(text)).slice(0, 3);
    const fill = (x) => x.replace(/\{SITE\}/g, CFG.siteUrl).replace(/\{LS\}/g, CFG.leagueSafeUrl).replace(/\$\{FEE\}/g, money_(CFG.fee)).replace(/\{MAX\}/g, CFG.maxPerPerson);
    const answers = hits.length ? hits.map((t) => fill(t.text)) :
      [fill('Most answers are in the FAQ: {SITE}/faq.html. Rules and payouts: {SITE}/rules.html. Your teams and lineups: {SITE}/myteams.html.')];
    if (!hits.length) m.star();
    sendMail_({ to: em, name: 'The Playoff Challenge', subject: reSubj, headers: ref.headers,
      body: 'Hi ' + first + ',\n\nThanks for your email. Here\'s a quick answer while Joel catches up on messages:\n\n' +
        (status.text ? 'Your account:\n' + status.text + '\n\n' : '') +
        answers.join('\n\n') +
        '\n\nIf this didn\'t answer your question, just reply and Joel will get back to you personally.\n— The Playoff Challenge (automatic reply)' });
    sh_('help').appendRow([m.getDate(), id, em, subj.slice(0, 120), hits.map((t) => t.id).join(',') || 'none',
      hits.length ? 'replied: FAQ' : 'replied: general + starred for Joel']);
  }));
}

/** Drop quoted earlier messages so old text doesn't trigger topics */
function helpBody_(b) {
  const cut = b.search(/\n\s*On .{5,120}wrote:|\n-{2,}\s*Original Message|\n\s*From: .*\n\s*Sent:|\n>/i);
  return (cut > 0 ? b.slice(0, cut) : b).slice(0, 4000);
}

/** The sender's registrations, payment and lineup status, in plain words */
function helpStatus_(email) {
  const base = baseEmail_(email);
  const regs = rows_('reg').filter((r) => r.Status !== 'Removed' && (r.BaseEmail === base || baseEmail_(r.PayEmail) === base));
  if (!regs.length) return { name: '', text: '' };
  const ids = new Set(regs.map((r) => r.RegID));
  const wk = openWeek_();
  const done = {};
  if (wk) rows_('lineups').filter((l) => Number(l.Week) === wk.mflWeek && l.MFLResult === 'OK').forEach((l) => (done[String(l.FID)] = true));
  const lines = rows_('teams').filter((t) => ids.has(t.RegID)).map((t) => {
    const fid = t.MFL_FID ? ('000' + t.MFL_FID).slice(-4) : '';
    const st = t.Paid !== true ? 'awaiting payment' : !fid ? 'paid, goes live after Week 16' :
      wk ? (done[fid] ? 'paid, ' + wk.round + ' lineup saved' : 'paid, no ' + wk.round + ' lineup yet') : 'paid';
    return '  • ' + t.TeamName + ': ' + st;
  });
  return { name: String(regs[0].Name || ''), text: lines.join('\n') };
}

function helpSummary_() {
  const day = Date.now() - 864e5;
  const recent = rows_('help').filter((h) => new Date(h.Received).getTime() > day && !/^skipped/.test(h.Action));
  if (!recent.length) return '';
  const forJoel = recent.filter((h) => /Joel|starred|left for/.test(h.Action));
  return '\n\nHelp emails (24h): ' + recent.length + ' answered automatically, ' + forJoel.length + ' need you' +
    (forJoel.length ? ':\n' + forJoel.map((h) => '  - ' + h.From + ': ' + h.Subject).join('\n') : '');
}


/* ================================================================== */
/* Automatic MFL team creation: paid team -> named MFL franchise         */
/* ================================================================== */
/*
 * Runs every 10 minutes (with the payment check) once MFL_LEAGUE_ID and the commissioner login are set.
 * Each paid team without an MFL franchise gets the next unused franchise in the league, renamed to the
 * team name (MFL import TYPE=franchises, OVERLAY=1, commissioner cookie). The player then gets one email
 * saying their teams are live. Set the league's number of franchises above the expected field size;
 * if it runs out, Joel gets an email to add more.
 */
/** Run from the editor or the sheet menu: creates MFL teams for paid entries now */
function createMflTeams() { createMflTeams_(); }

function createMflTeams_() {
  if (!MFL.league || !P.getProperty('MFL_USER') || !P.getProperty('MFL_PASS')) return;
  const teams = rows_('teams');
  const todo = teams.filter((t) => t.Paid === true && !t.MFL_FID);
  if (!todo.length) return;
  const lock = LockService.getScriptLock(); const mine = lock.tryLock(1);   // fine if the caller already holds it
  try {
    const lg = mflLeagueCommish_();
    const all = list_(lg.franchises && lg.franchises.franchise).map((f) => String(f.id));
    const used = new Set(teams.filter((t) => t.MFL_FID).map((t) => ('000' + t.MFL_FID).slice(-4)));
    const free = all.filter((id) => !used.has(id)).sort();
    if (free.length < todo.length) {
      if (!CacheService.getScriptCache().get('mflFull')) {
        CacheService.getScriptCache().put('mflFull', '1', 21600);
        sendMail_(CFG.admin, 'Playoff Challenge: add more MFL franchises',
          'The MFL league has ' + all.length + ' franchises and ' + (used.size + todo.length) + ' paid teams need one.\n' +
          'In MFL: Setup → General League Setup → Number of Franchises. Raise it, and the rest are created on the next run.');
      }
    }
    const batch = todo.slice(0, free.length).map((t, i) => ({ t, fid: free[i], name: String(t.TeamName).slice(0, 40) }));
    if (!batch.length) return;
    const xml = '<franchises>' + batch.map((b) => '<franchise id="' + b.fid + '" name="' + xmlEsc_(b.name) + '"/>').join('') + '</franchises>';
    const res = mflImport_({ TYPE: 'franchises', DATA: xml, OVERLAY: '1' });
    if (!res.ok) {
      sendMail_(CFG.admin, 'Playoff Challenge: MFL team creation failed', 'MFL said: ' + res.error + '\nIt will retry in 10 minutes.');
      return;
    }
    const byReg = {};
    batch.forEach((b) => {
      set_('teams', b.t._row, 'MFL_FID', b.fid);
      set_('teams', b.t._row, 'InviteSent', new Date());
      (byReg[b.t.RegID] = byReg[b.t.RegID] || []).push(b.t.TeamName);
    });
    CacheService.getScriptCache().remove('mflLeague');
    const regs = {}; rows_('reg').forEach((r) => (regs[r.RegID] = r));
    Object.keys(byReg).forEach((id) => {
      const r = regs[id]; if (!r) return;
      const wk = openWeek_();
      sendMail_({ to: r.Email, name: 'The Playoff Challenge',
        subject: (byReg[id].length === 1 ? 'Your team is live: ' + byReg[id][0] : 'Your ' + byReg[id].length + ' teams are live'),
        body: 'Hi ' + String(r.Name).split(' ')[0] + ',\n\nGood news: ' + (byReg[id].length === 1 ? 'your team is' : 'your teams are') +
          ' now set up on MyFantasyLeague, the official scoring host:\n' + byReg[id].map((n) => '  • ' + n).join('\n') +
          '\n\nYou don\'t need an MFL account. Set every lineup here, signing in with this email:\n' + CFG.siteUrl + '/myteams.html\n\n' +
          (wk ? wk.round + ' lineups lock ' + Utilities.formatDate(new Date(wk.lock), 'America/New_York', "EEE MMM d 'at' h:mm a 'ET'") + '.\n\n' : '') +
          '— The Playoff Challenge' });
    });
  } finally { if (mine) lock.releaseLock(); }
}

/**
 * Reads the week's starters back from MFL (commissioner view of live scoring) and compares.
 * true = matches, false = MFL shows something else, null = couldn't check (never blocks a save).
 */
function mflVerifyLineup_(fid, week, starters) {
  try {
    const get = (cookie) => UrlFetchApp.fetch('https://' + MFL.host + '/' + MFL.year + '/export?TYPE=liveScoring&L=' + MFL.league + '&W=' + week + '&DETAILS=1&JSON=1',
      { muteHttpExceptions: true, headers: { 'User-Agent': MFL.ua, Cookie: 'MFL_USER_ID=' + cookie } });
    let r = get(mflCookie_(false));
    if (r.getResponseCode() !== 200) r = get(mflCookie_(true));
    const ls = (JSON.parse(r.getContentText()) || {}).liveScoring;
    if (!ls) return null;
    let rows = list_(ls.franchise);
    list_(ls.matchup).forEach((m) => (rows = rows.concat(list_(m.franchise))));
    const fr = rows.find((f) => String(f.id) === ('000' + fid).slice(-4));
    if (!fr) return null;
    const got = list_(fr.players && fr.players.player).filter((x) => !x.status || x.status === 'starter').map((x) => String(x.id)).sort();
    const want = starters.map(String).sort();
    return got.length === want.length && got.every((x, i) => x === want[i]);
  } catch (e) { console.warn('mflVerifyLineup_', e); return null; }
}

function mflLeagueCommish_() {
  const c = CacheService.getScriptCache().get('mflLeague');
  if (c) return JSON.parse(c);
  const get = (cookie) => UrlFetchApp.fetch('https://' + MFL.host + '/' + MFL.year + '/export?TYPE=league&L=' + MFL.league + '&JSON=1',
    { muteHttpExceptions: true, headers: { 'User-Agent': MFL.ua, Cookie: 'MFL_USER_ID=' + cookie } });
  let r = get(mflCookie_(false));
  if (r.getResponseCode() !== 200) r = get(mflCookie_(true));
  const lg = JSON.parse(r.getContentText()).league || {};
  CacheService.getScriptCache().put('mflLeague', JSON.stringify({ franchises: lg.franchises }), 300);
  return lg;
}

/** Commissioner import (POST) with one retry on a stale login */
function mflImport_(payload) {
  const send = (cookie) => UrlFetchApp.fetch('https://' + MFL.host + '/' + MFL.year + '/import', {
    method: 'post', muteHttpExceptions: true, followRedirects: true,
    headers: { 'User-Agent': MFL.ua, Cookie: 'MFL_USER_ID=' + cookie },
    payload: Object.assign({ L: MFL.league, XML: '1' }, payload),
  });
  let r = send(mflCookie_(false)), t = r.getContentText();
  if (!/<status>\s*OK/i.test(t)) { r = send(mflCookie_(true)); t = r.getContentText(); }
  if (r.getResponseCode() === 200 && /<status>\s*OK\s*<\/status>|"status"\s*:\s*"OK"/i.test(t)) return { ok: true };
  const raw = (t.match(/<error[^>]*>([\s\S]*?)<\/error>/i) || [])[1] || t;
  const err = raw.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').replace(/<br\s*\/?>/gi, '; ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 200);
  return { ok: false, error: err || ('HTTP ' + r.getResponseCode()) };
}
function xmlEsc_(x) { return String(x).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;'); }
