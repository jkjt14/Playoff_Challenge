// ============================================================
// THE PLAYOFF CHALLENGE — SITE SETTINGS
// Everything you'd normally need to change lives in this file.
// ============================================================
window.TPC = {
  season: 2026,                 // NFL season (playoffs run Jan–Feb 2027)
  entryFee: 25,                 // $ per entry
  ringCost: 55,                 // champion's ring (TrophySmack via LeagueSafe), taken off the top before final payouts
  maxEntriesPerPerson: 3,
  contactEmail: "play@theplayoffchallenge.com",
  // Paid entries in past seasons. Each one shows in the prize picker labelled with its year;
  // the most recent season is the starting value until this year passes showCountsAt.
  pastEntries: { 2025: 39, 2020: 29, 2019: 256, 2018: 230, 2017: 115, 2016: 81, 2015: 115 },
  showCountsAt: 10,             // hide live entry count / pool until this many paid entries

  // Paste your LeagueSafe league join link here once the league is created.
  // Players always pay on leaguesafe.com — never on this site.
  // Paid fantasy contests aren't allowed (or need a state licence) here, so registration is closed to residents.
  blockedStates: ["HI", "ID", "MT", "NV", "WA"],
  leagueSafeUrl: "https://www.leaguesafe.com/join/4490004",

  // Google Apps Script web app URL (see apps-script/README in the repo).
  // Leave blank to run the site in preview mode (form won't submit).
  registerEndpoint: "https://script.google.com/macros/s/AKfycbyCyDRTzFgJt8MgQJf4WPs65pqy6Ych7LzBNCihOy2ycl7tRFBEHdpt70F7DYznbJlh/exec",

  // MyFantasyLeague league details (fill in after MFL opens playoff leagues after Week 16)
  mfl: {
    host: "www.myfantasyleague.com",   // e.g. "www46.myfantasyleague.com"
    leagueId: "",                      // e.g. "12345"
    year: 2026,
  },

  // Registration closes at the first Wild Card kickoff (ET).
  registrationClose: "2027-01-16T16:30:00-05:00",

  // Free-entry drawings. Every entry PAID on LeagueSafe by the deadline = 1 ticket.
  // The backend draws automatically at drawAt and the home page shows the winner.
  // (Keep these dates in sync with the same list at the top of apps-script/Code.gs.)
  drawings: [
    { id: "EB", name: "New Year’s Free Entry Drawing", tag: "NEW YEAR’S FREE ENTRY DRAWING", headline: "Pay by Dec 31. Win a FREE entry.",
      deadline: "2026-12-31T23:59:00-05:00", drawAt: "2027-01-01T00:01:00-05:00",
      deadlineText: "December 31 at 11:59 PM ET", drawText: "Jan 1 at 12:01 AM ET",
      carry: "Every New Year’s ticket is also entered in the Kickoff Free Entry Drawing on Jan 16, so it counts twice." },
    { id: "LC", name: "Kickoff Free Entry Drawing", tag: "KICKOFF FREE ENTRY DRAWING", headline: "In by Friday night. Win a FREE entry.",
      deadline: "2027-01-15T23:59:00-05:00", drawAt: "2027-01-16T09:00:00-05:00",
      deadlineText: "Friday, January 15 at 11:59 PM ET", drawText: "Sat Jan 16 at 9 AM ET, before kickoff",
      carry: "All New Year’s tickets are already in this drawing." },
  ],
  drawingShowCountAt: 10,
  referralCap: 5,               // most bonus tickets one person can earn by referring new players       // show live ticket count once there are this many

  // Lineup lock = kickoff of the FIRST game of each playoff round (ET).
  // Update exact kickoff times once the NFL posts the schedule.
  // mflWeek = the week number MFL uses for that round. Keep in sync with WEEKS in apps-script/Code.gs.
  weeks: [
    { round: "Wild Card",   short: "WC",   mflWeek: 19, lock: "2027-01-16T16:30:00-05:00" },
    { round: "Divisional",  short: "DIV",  mflWeek: 20, lock: "2027-01-23T16:30:00-05:00" },
    { round: "Conference",  short: "CONF", mflWeek: 21, lock: "2027-01-31T15:00:00-05:00" },
    { round: "Super Bowl",  short: "SB",   mflWeek: 22, lock: "2027-02-14T18:30:00-05:00" },
  ],

  // Live data comes from this site's own /api (Cloudflare Pages Functions). Leave as is.
  apiBase: "/api",
  // Lineup slots, in order. FLEX takes RB, WR or TE.
  slots: ["QB", "RB", "RB", "WR", "WR", "WR", "TE", "FLEX", "Def"],

  // Weekly High Score prize tiers (locked at the start of Wild Card weekend)
  weeklyPrizeTiers: [
    { min: 1,   prize: 25 }, { min: 100, prize: 30 }, { min: 150, prize: 35 },
    { min: 200, prize: 40 }, { min: 250, prize: 45 }, { min: 300, prize: 50 },
    { min: 350, prize: 55 }, { min: 400, prize: 60 }, { min: 450, prize: 65 },
    { min: 500, prize: 70 },
  ],
  // Final payouts: about the top 10% of entries get paid (FFPC pays the top 11.3%).
  // Percentages are of the pool left after the four weekly prizes. Every place pays at least ~2x the entry fee.
  payoutTiers: [
    { min: 1,   pct: [60, 30, 10] },
    { min: 50,  pct: [45, 25, 15, 10, 5] },
    { min: 100, pct: [35, 20, 12, 9, 7, 5, 4, 3, 3, 2] },
    { min: 150, pct: [30, 17, 11, 8, 6, 5, 4, 3.5, 3, 2.5, 2.5, 2, 2, 1.75, 1.75] },
    { min: 200, pct: [28, 16, 10, 7.5, 6, 5, 4, 3.5, 3, 2.5].concat(Array(10).fill(1.45)) },
    { min: 300, pct: [26, 15, 10, 7, 5.5, 4.5, 3.75, 3.25, 2.75, 2.25].concat(Array(10).fill(1.2), Array(10).fill(0.8)) },
  ],
};
