/* The Playoff Challenge — shared site script (no build step, no frameworks) */
(function () {
  const C = window.TPC;
  const $ = (s, el = document) => el.querySelector(s);
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const money = (n) => "$" + Number(n || 0).toLocaleString("en-US", { maximumFractionDigits: 0 });

  /* ---------------- Header / nav / footer ---------------- */
  const PAGES = [
    ["index.html", "Home"], ["register.html", "Register"], ["myteams.html", "My Teams"], ["live.html", "Live"],
    ["standings.html", "Standings"], ["used.html", "Used Players"], ["rules.html", "Rules"],
    ["champions.html", "Champions"], ["faq.html", "FAQ"], ["constitution.html", "Constitution"],
  ];
  function chrome() {
    const page = document.body.dataset.page || "index.html";
    const hero = document.body.dataset.hero !== "small" && document.body.dataset.hero !== "none";
    const top = document.createElement("div");
    top.innerHTML = `
      <header class="hero" ${document.body.dataset.hero === "none" ? "hidden" : hero ? "" : 'style="padding:28px 20px 22px"'}>
        <div class="snow" aria-hidden="true"></div>
        <h1>The Playoff Challenge</h1>
        <p class="tag">Survive the Storm. Claim the Title.</p>
        ${hero ? '<p class="sub">Pick a new lineup each week of the NFL playoffs — but once you use a player, they’re gone for good.</p>' : ""}
      </header>
      <nav class="top" aria-label="Main"><div class="wrap">
        ${PAGES.map(([h, t]) => `<a href="${h}" class="${h === page ? "active" : ""}">${t}</a>`).join("")}
      </div></nav>`;
    document.body.prepend(...top.children);
    const f = document.createElement("footer");
    f.innerHTML = `© ${C.season + 1} The Playoff Challenge · Fan-run contest. Not affiliated with the NFL, MyFantasyLeague or LeagueSafe.<br>
      Questions? <a href="mailto:${C.contactEmail}">${C.contactEmail}</a> · <a href="free.html">Free drawing entry</a>`;
    document.body.append(f);
  }

  /* ---------------- Helpers ---------------- */
  function weeklyPrize(entries) {
    let p = C.weeklyPrizeTiers[0].prize;
    for (const t of C.weeklyPrizeTiers) if (entries >= t.min) p = t.prize;
    return p;
  }
  // Final payout table for a given number of paid entries
  function payouts(entries) {
    const n = Math.max(1, entries || 1);
    let t = C.payoutTiers[0];
    for (const x of C.payoutTiers) if (n >= x.min) t = x;
    const pool = n * C.entryFee, weekly = weeklyPrize(n) * 4, net = pool - weekly;
    const rows = t.pct.map((p) => Math.floor(net * p / 100));
    rows[0] += net - rows.reduce((s, v) => s + v, 0);           // rounding leftovers go to 1st
    return { pool, weekly: weeklyPrize(n), net, rows, pct: t.pct };
  }
  function ord(i) { const s = ["th", "st", "nd", "rd"], v = i % 100; return i + (s[(v - 20) % 10] || s[v] || s[0]); }
  function payoutHTML(entries) {
    const p = payouts(entries), out = [];
    for (let i = 0; i < p.rows.length; i++) {
      let j = i; while (j + 1 < p.rows.length && p.rows[j + 1] === p.rows[i] && p.pct[j + 1] === p.pct[i]) j++;
      out.push(`<tr><td>${i === j ? ord(i + 1) : ord(i + 1) + "–" + ord(j + 1)}</td><td class="num">${p.pct[i]}%</td><td class="num">${money(p.rows[i])}${i === j ? "" : " each"}</td></tr>`);
      i = j;
    }
    return `<p class="small">With <b>${entries}</b> paid entries: pool <b>${money(p.pool)}</b> · weekly high score <b>${money(p.weekly)}</b> × 4 · final prizes <b>${money(p.net)}</b> to the top <b>${p.rows.length}</b></p>
      <table class="tbl"><thead><tr><th>Finish</th><th class="num">Share</th><th class="num">Prize</th></tr></thead><tbody>${out.join("")}</tbody></table>`;
  }
  function payoutWidget(el, start) {
    if (!el) return;
    const marks = [25, 50, 100, 150, 200, 225, 250, 300, 400];
    el.innerHTML = `<label for="pe" class="small">Show payouts for <select id="pe">${marks.map((m) => `<option ${m === start ? "selected" : ""}>${m}</option>`).join("")}${marks.includes(start) ? "" : `<option selected>${start}</option>`}</select> paid entries</label><div id="pt"></div>`;
    const draw = () => ($("#pt", el).innerHTML = payoutHTML(Number($("#pe", el).value)));
    $("#pe", el).addEventListener("change", draw); draw();
  }
  function nextLock(now = new Date()) {
    return C.weeks.map((w) => ({ ...w, d: new Date(w.lock) })).find((w) => w.d > now) || null;
  }
  function countdownText(d) {
    let s = Math.max(0, Math.floor((d - new Date()) / 1000));
    const dd = Math.floor(s / 86400); s -= dd * 86400;
    const hh = Math.floor(s / 3600); s -= hh * 3600;
    const mm = Math.floor(s / 60);
    return dd ? dd + "d " + hh + "h" : hh + "h " + String(mm).padStart(2, "0") + "m";
  }
  const fmtET = (d) => new Date(d).toLocaleString("en-US", { timeZone: "America/New_York", weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) + " ET";
  async function getJSON(url) {
    const r = await fetch(url + (url.includes("?") ? "&" : "?") + "t=" + Date.now());
    if (!r.ok) throw new Error(r.status);
    return r.json();
  }
  async function getStats() {
    if (C.registerEndpoint) {
      try { return await getJSON(C.registerEndpoint + "?action=stats"); } catch (e) { /* fall back */ }
    }
    return getJSON("data/status.json");
  }
  const mflHome = () => C.mfl.leagueId ? `https://${C.mfl.host}/${C.mfl.year}/home/${C.mfl.leagueId}` : null;
  const mflLineup = (fid) => C.mfl.leagueId ? `https://${C.mfl.host}/${C.mfl.year}/options?L=${C.mfl.leagueId}&F=${fid}&O=02` : null;
  function demoBanner(data) {
    if (data && data.demo) {
      const b = document.createElement("div");
      b.className = "demo-banner";
      b.textContent = "Preview — showing sample data until the MFL league goes live.";
      $("main").prepend(b);
    }
  }
  async function sha256(text) {
    const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
    return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
  }
  // Same normalisation the backend uses: lowercase, trim, Gmail dots/+tags removed
  function baseEmail(e) {
    e = String(e || "").trim().toLowerCase();
    const [u, dom] = e.split("@");
    if (!dom) return e;
    if (dom === "gmail.com" || dom === "googlemail.com") return u.split("+")[0].replace(/\./g, "") + "@gmail.com";
    return u.split("+")[0] + "@" + dom;
  }

  /* ---------------- Home ---------------- */
  async function home() {
    const nl = nextLock();
    const cd = $("#cd"), cdl = $("#cdl");
    if (cd) {
      const regClose = new Date(C.registrationClose);
      const target = new Date() < regClose ? { d: regClose, label: "Registration closes" } : nl ? { d: nl.d, label: nl.round + " lock" } : null;
      if (target) { cdl.textContent = target.label; const tick = () => (cd.textContent = countdownText(target.d)); tick(); setInterval(tick, 30000); }
      else { cdl.textContent = "Status"; cd.textContent = "Final"; }
    }
    // Free entry drawing promo (New Year’s, then Kickoff)
    const pr = $("#promo");
    const now = new Date();
    const draws = (C.drawings || []).map((d) => ({ ...d, dl: new Date(d.deadline) }));
    const active = draws.find((d) => now < d.dl);
    const closed = draws.filter((d) => now >= d.dl);
    const regOpen = now < new Date(C.registrationClose);
    if (pr && active) {
      $("#pr-tag").textContent = active.tag;
      $("#pr-h").textContent = active.headline;
      $("#pr-p").innerHTML = `Every entry you pay for by <b>${esc(active.deadlineText)}</b> is a ticket, and so is every <b>new player you bring in</b> who pays (up to ${C.referralCap}). The winner gets an entry fee back or a free extra team. Drawn automatically ${esc(active.drawText)}.<br><b>${esc(active.carry)}</b>`;
      const t = () => ($("#pr-cd").textContent = countdownText(active.dl)); t(); setInterval(t, 30000);
    } else if (pr && closed.length) {
      const last = closed[closed.length - 1];
      pr.classList.add("done");
      $("#pr-tag").textContent = last.tag.replace("DRAWING", "WINNER");
      $("#pr-h").textContent = "Winner coming up…";
      $("#pr-p").textContent = "The drawing runs automatically " + last.drawText + ". Check back shortly.";
      if (!regOpen) $("#pr-btn").hidden = true; else $("#pr-btn").textContent = "REGISTER NOW";
    } else if (pr) pr.hidden = true;
    try {
      const s = await getStats();
      const ds = s.drawings || {};
      if (pr && active) {
        const n = (ds[active.id] && ds[active.id].tickets) || 0;
        if (n >= (C.drawingShowCountAt || 0)) { $("#pr-n").textContent = n; $("#pr-l").textContent = "tickets in"; }
        else { $("#pr-n").textContent = "Be first"; $("#pr-l").textContent = "best odds now"; }
      }
      // winners of finished drawings
      const wins = closed.filter((d) => ds[d.id] && ds[d.id].winner).map((d) => ({ d, w: ds[d.id].winner }));
      if (pr && !active && wins.length && wins[wins.length - 1].d === closed[closed.length - 1]) {
        const { d, w } = wins[wins.length - 1];
        $("#pr-h").textContent = "Congrats, " + w.display + "!";
        $("#pr-p").textContent = "Drawn automatically from " + w.tickets + " tickets. " + (regOpen ? "Still time to get in before the Wild Card lock." : "Good luck to everyone this postseason!");
      }
      const earlier = active ? wins : wins.slice(0, -1);
      if (pr && earlier.length) {
        const el = $("#pr-win"); el.hidden = false;
        el.textContent = earlier.map(({ d, w }) => d.name.replace(" Drawing", "") + " winner: " + w.display).join(" · ");
      }
      const n = s.paidEntries || 0;
      if (n >= (C.showCountsAt || 0)) {
        $("#st-entries").textContent = n;
        $("#st-pool").textContent = money(n * C.entryFee);
      } else {
        $("#st-entries").textContent = "Open";
        $("#st-pool").textContent = "Growing";
      }
      $("#st-weekly").textContent = money(weeklyPrize(s.paidEntries || 0));
    } catch (e) { /* stats optional */ }
    $("#fee").textContent = money(C.entryFee);
    $("#max").textContent = C.maxEntriesPerPerson;
    const lsLinks = document.querySelectorAll("[data-leaguesafe]");
    lsLinks.forEach((a) => (a.href = C.leagueSafeUrl));
    const tiers = $("#tiers");
    if (tiers) tiers.innerHTML = C.weeklyPrizeTiers.map((t, i) => {
      const next = C.weeklyPrizeTiers[i + 1];
      return `<tr><td>${t.min}${next ? "–" + (next.min - 1) : "+"}</td><td class="num">${money(t.prize)}</td></tr>`;
    }).join("");
    let n = 0; try { n = (await getStats()).paidEntries || 0; } catch (e) {}
    payoutWidget($("#payouts"), n >= C.showCountsAt ? n : 225);
  }

  /* ---------------- Register ---------------- */
  function register() {
    const form = $("#reg"), teams = $("#teams"), countSel = $("#count");
    for (let i = 1; i <= C.maxEntriesPerPerson; i++) countSel.insertAdjacentHTML("beforeend", `<option value="${i}">${i} ${i === 1 ? "entry" : "entries"} — ${money(i * C.entryFee)}</option>`);
    if (new Date() > new Date(C.registrationClose)) {
      form.innerHTML = `<div class="alert info">Registration is closed for ${C.season}. See you next year!</div>`;
      return;
    }
    function draw() {
      const n = +countSel.value;
      const prev = [...teams.querySelectorAll("[name=tname]")].map((i) => i.value);
      teams.innerHTML = "";
      for (let i = 1; i <= n; i++) {
        teams.insertAdjacentHTML("beforeend", `
          <div class="team-card">
            <label>Team ${i} name</label>
            <input name="tname" maxlength="32" required value="${esc(prev[i - 1] || "")}" placeholder="e.g. Frozen Tundra${n > 1 ? " " + i : ""}">
          </div>`);
      }
      $("#total").textContent = money(n * C.entryFee);
    }
    countSel.addEventListener("change", draw);
    // Returning-player links: register.html?n=Name&e=email&c=2 (from Mailchimp or the past-players list)
    const qs = new URLSearchParams(location.search);
    const clean = (v) => (v && !/\*\|/.test(v) ? v : "");      // ignore unfilled Mailchimp merge tags
    if (clean(qs.get("n"))) $("#name").value = clean(qs.get("n")).trim();
    if (clean(qs.get("e"))) $("#email").value = clean(qs.get("e")).trim().toLowerCase();
    const c = +qs.get("c");
    if (c >= 1 && c <= C.maxEntriesPerPerson) countSel.value = String(c);
    const src = (qs.get("src") || "").slice(0, 30);
    try {
      const ref = clean(qs.get("ref") || "");
      if (ref) localStorage.setItem("tpc_ref", ref.slice(0, 80));
      const saved = localStorage.getItem("tpc_ref");
      if (saved) { $("#referrer").value = saved; $("#refNote").hidden = false; }
    } catch (e) {}
    draw();
    if ($("#email").value && $("#name").value) { $("#welcome").hidden = false; $("#welcomeName").textContent = $("#name").value.split(" ")[0]; }

    form.addEventListener("submit", async (ev) => {
      ev.preventDefault();
      const msg = $("#msg"); msg.innerHTML = "";
      const cards = [...teams.querySelectorAll(".team-card")];
      const teamList = cards.map((c) => ({ name: c.querySelector("[name=tname]").value.trim() }));
      if (teamList.some((t) => !t.name)) { msg.innerHTML = `<div class="alert err">Give every team a name.</div>`; return; }
      if (new Set(teamList.map((t) => t.name.toLowerCase())).size !== teamList.length) { msg.innerHTML = `<div class="alert err">Each team needs its own name.</div>`; return; }
      if (!$("#agree").checked) { msg.innerHTML = `<div class="alert err">Please confirm you're 18+ and agree to the rules.</div>`; return; }
      const payload = {
        name: $("#name").value.trim(), email: $("#email").value.trim().toLowerCase(),
        payEmail: $("#email").value.trim().toLowerCase(), lsName: $("#lsName").value.trim(),
        entries: teamList.length, teams: teamList, referrer: $("#referrer").value.trim(),
        state: $("#state").value, src, ts: new Date().toISOString(), hp: $("#website").value,
      };
      const btn = $("#submitBtn"); btn.disabled = true; btn.textContent = "Saving your entries… (a few seconds)";
      try {
        if (!C.registerEndpoint) throw new Error("preview");
        // text/plain avoids a CORS preflight with Google Apps Script
        const r = await fetch(C.registerEndpoint, { method: "POST", headers: { "Content-Type": "text/plain;charset=utf-8" }, body: JSON.stringify(payload) });
        const j = await r.json();
        if (!j.ok) throw new Error(j.error || "Something went wrong");
        showPay(payload, j.regId);
      } catch (e) {
        if (e.message === "preview") { showPay(payload, "PREVIEW"); }
        else { msg.innerHTML = `<div class="alert err">${esc(e.message)} — please try again or email ${esc(C.contactEmail)}.</div>`; btn.disabled = false; btn.textContent = "Save my entries"; }
      }
    });
    function showPay(p, regId) {
      $("#step1").hidden = true;
      const s2 = $("#step2"); s2.hidden = false;
      $("#payAmt").textContent = money(p.entries * C.entryFee);
      $("#payEntries").textContent = p.entries + (p.entries === 1 ? " entry" : " entries");
      $("#lsNameShow").textContent = p.lsName || p.name;
      $("#regId").textContent = regId;
      $("#payBtn").href = C.leagueSafeUrl;
      setupShare();
      s2.scrollIntoView({ behavior: "smooth" });
    }
  }

  /* ---------------- Free drawing entry ---------------- */
  function free() {
    const active = (C.drawings || []).find((d) => new Date() < new Date(d.deadline));
    if (!active) { $("#freeForm").innerHTML = `<div class="alert info">No drawing is open right now. Thanks for checking!</div>`; return; }
    const name = active.name.replace(" Drawing", "");
    $("#freeWhich").textContent = `Open now: the ${active.name}. Enter by ${active.deadlineText}; drawn ${active.drawText}. ${active.carry}`;
    $("#freeForm").addEventListener("submit", async (ev) => {
      ev.preventDefault();
      const msg = $("#fMsg"), email = $("#fEmail").value.trim().toLowerCase(), nm = $("#fName").value.trim();
      if (!nm || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) { msg.innerHTML = `<div class="alert err">Please enter your name and a valid email.</div>`; return; }
      if (!$("#fAgree").checked) { msg.innerHTML = `<div class="alert err">Please confirm you're 18+ and eligible.</div>`; return; }
      const btn = $("#fBtn"); btn.disabled = true;
      try {
        if (!C.registerEndpoint) throw new Error("preview");
        const r = await fetch(C.registerEndpoint, { method: "POST", headers: { "Content-Type": "text/plain;charset=utf-8" },
          body: JSON.stringify({ action: "free", name: nm, email, drawing: active.id, hp: $("#fWebsite").value }) });
        const j = await r.json();
        if (!j.ok) throw new Error(j.error || "Something went wrong");
        $("#freeForm").innerHTML = `<div class="alert ok">You’re in! One free ticket for the ${esc(active.name)}. Good luck.</div>`;
      } catch (e) {
        if (e.message === "preview") $("#freeForm").innerHTML = `<div class="alert ok">Preview mode — in the live site this saves your free ticket.</div>`;
        else { msg.innerHTML = `<div class="alert err">${esc(e.message)}</div>`; btn.disabled = false; }
      }
    });
  }

  /* ---------------- Text a friend ---------------- */
  function setupShare() {
    const site = location.origin && location.origin.startsWith("http") ? location.origin : "https://theplayoffchallenge.com";
    const reg = ($("#regId") && $("#regId").textContent) || "";
    const link = site + "/register.html" + (/^TPC\d{4}-/.test(reg) ? "?ref=" + encodeURIComponent(reg) : "");
    const msg = `I'm in The Playoff Challenge — one-and-done NFL playoff fantasy. New lineup every playoff week, each player once. $${C.entryFee}/entry and the prize pool is held by LeagueSafe. Join me: ${link}`;
    if ($("#myLink")) $("#myLink").textContent = link;
    const sms = $("#shareSms"), copy = $("#shareCopy"), nat = $("#shareNative");
    if (!sms) return;
    sms.href = "sms:?&body=" + encodeURIComponent(msg);
    copy.addEventListener("click", async () => {
      try { await navigator.clipboard.writeText(msg); copy.textContent = "Copied!"; }
      catch (e) { $("#shareText").hidden = false; $("#shareText").value = msg; $("#shareText").select(); }
    });
    if (navigator.share) { nat.hidden = false; nat.addEventListener("click", () => navigator.share({ text: msg }).catch(() => {})); }
  }

  /* ---------------- Standings ---------------- */
  async function standings() {
    const box = $("#standings");
    let d;
    try { d = await getJSON("data/standings.json"); } catch (e) { box.innerHTML = `<p class="muted">Standings appear here once Wild Card weekend kicks off.</p>`; return; }
    demoBanner(d);
    $("#upd").textContent = d.updated ? "Updated " + fmtET(d.updated) : "";
    const wk = d.weeks || ["WC", "DIV", "CONF", "SB"];
    const rows = [...d.teams].sort((a, b) => b.total - a.total);
    const draw = (q = "") => {
      q = q.toLowerCase();
      let rank = 0, last = null;
      box.innerHTML = `<div class="scroll"><table class="tbl"><thead><tr><th>#</th><th>Team</th>${wk.map((w) => `<th class="num">${w}</th>`).join("")}<th class="num">Total</th></tr></thead><tbody>
        ${rows.map((t, i) => { if (t.total !== last) { rank = i + 1; last = t.total; } return { t, rank }; })
          .filter(({ t }) => !q || t.name.toLowerCase().includes(q))
          .map(({ t, rank }) => `<tr><td>${rank}</td><td>${esc(t.name)}</td>${wk.map((_, i) => `<td class="num">${t.weekly[i] == null ? "–" : t.weekly[i].toFixed(1)}</td>`).join("")}<td class="num"><b>${t.total.toFixed(1)}</b></td></tr>`).join("")}
      </tbody></table></div>`;
    };
    draw();
    $("#q").addEventListener("input", (e) => draw(e.target.value));
    const ww = $("#winners");
    ww.innerHTML = (d.weeklyWinners || []).length
      ? d.weeklyWinners.map((w) => `<tr><td>${esc(w.week)}</td><td>${w.teams.map(esc).join(", ")}</td><td class="num">${w.score.toFixed(1)}</td></tr>`).join("")
      : `<tr><td colspan="3" class="muted">No completed weeks yet.</td></tr>`;
  }

  /* ---------------- Used players ---------------- */
  async function used() {
    const box = $("#used");
    let d;
    try { d = await getJSON("data/used.json"); } catch (e) { box.innerHTML = `<p class="muted">Used players appear here after each week's lineups lock.</p>`; return; }
    demoBanner(d);
    $("#upd").textContent = d.updated ? "Updated " + fmtET(d.updated) : "";
    const teams = Object.entries(d.teams).map(([fid, t]) => ({ fid, ...t })).sort((a, b) => a.name.localeCompare(b.name));
    const sel = $("#team");
    sel.innerHTML = `<option value="">Choose a team…</option>` + teams.map((t) => `<option value="${t.fid}">${esc(t.name)}</option>`).join("");
    const pre = new URLSearchParams(location.search).get("f");
    const show = (fid) => {
      const t = d.teams[fid];
      if (!t) { box.innerHTML = ""; return; }
      const order = ["QB", "RB", "WR", "TE", "Def"];
      const by = {}; t.used.forEach((p) => (by[p.pos] = by[p.pos] || []).push(p));
      box.innerHTML = `<p><b>${esc(t.name)}</b> has used <b>${t.used.length}</b> player${t.used.length === 1 ? "" : "s"}. They can't be started again.</p>` +
        order.filter((pos) => by[pos]).map((pos) => `<h3>${pos === "Def" ? "Defense / ST" : pos}</h3><div class="chips">${by[pos].map((p) => `<span class="chip"><b>${esc(p.week)}</b>${esc(p.name)} <span class="muted">${esc(p.nfl)}</span></span>`).join("")}</div>`).join("") +
        (mflLineup(fid) ? `<p style="margin-top:16px"><a class="btn btn-teal" href="${mflLineup(fid)}">Set this team’s lineup on MFL</a></p>` : "");
    };
    sel.addEventListener("change", () => show(sel.value));
    if (pre && d.teams[pre]) { sel.value = pre; show(pre); }
  }

  /* ---------------- Player account (sign-in by email link) ---------------- */
  const DEMO = !C.registerEndpoint;            // preview mode: no backend connected yet
  const store = {
    get: (k) => { try { return localStorage.getItem("tpc_" + k); } catch (e) { return null; } },
    set: (k, v) => { try { v == null ? localStorage.removeItem("tpc_" + k) : localStorage.setItem("tpc_" + k, v); } catch (e) {} },
  };
  async function api(action, data = {}) {
    if (DEMO) return demoApi(action, data);
    const r = await fetch(C.registerEndpoint, { method: "POST", headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify({ action, session: store.get("session"), ...data }) });
    const j = await r.json();
    if (!j.ok && /sign in again/i.test(j.error || "")) { store.set("session", null); }
    return j;
  }
  // Preview-only stand-in for the backend, so the pages can be tried before launch
  let demoSaved = {};
  async function demoApi(action, d) {
    if (action === "login") return { ok: true };
    if (action === "verify") return { ok: true, session: "demo-session", email: "you@example.com" };
    if (action === "teams") return { ok: true, email: "you@example.com", week: openWeek(), teams: [
      { fid: "0001", name: "Frozen Tundra", ready: true, paid: true, saved: demoSaved["0001"] || null },
      { fid: "0002", name: "Snow Globe Squad", ready: true, paid: true, saved: demoSaved["0002"] || null }] };
    if (action === "lineup") { demoSaved[d.fid] = { starters: d.starters, at: new Date().toISOString() }; return { ok: true, savedAt: new Date().toISOString() }; }
    return { ok: true };
  }
  const openWeek = () => C.weeks.find((w) => new Date() < new Date(w.lock)) || null;
  const liveWeek = () => [...C.weeks].reverse().find((w) => new Date() >= new Date(w.lock)) || null;
  const apiUrl = (path) => (DEMO ? { pool: "data/demo_pool.json", live: "data/demo_live.json" }[path.split("?")[0]] : C.apiBase + "/" + path);

  /* ---------------- My Teams ---------------- */
  async function myteams() {
    const box = $("#mine"), signin = $("#signin");
    // arriving from the emailed link: #login=TOKEN
    const m = location.hash.match(/login=([A-Za-z0-9]+)/);
    if (m) {
      history.replaceState(null, "", location.pathname);
      box.innerHTML = `<p class="muted">Signing you in…</p>`;
      const j = await api("verify", { token: m[1] });
      if (j.ok) { store.set("session", j.session); store.set("email", j.email); }
      else box.innerHTML = `<div class="alert err">${esc(j.error)}</div>`;
    }
    if (!store.get("session")) {
      signin.hidden = false;
      $("#find").addEventListener("submit", async (ev) => {
        ev.preventDefault();
        const email = $("#lookup").value.trim();
        $("#sendBtn").disabled = true;
        await api("login", { email });
        if (DEMO) { const v = await api("verify", {}); store.set("session", v.session); store.set("email", v.email); location.reload(); return; }
        const wrap = document.createElement("div"); $("#find").replaceWith(wrap);
        wrap.innerHTML = `<div class="alert ok">Check your inbox: if <b>${esc(email)}</b> is registered, a <b>6-digit code</b> is on its way from play@theplayoffchallenge.com. Not in your inbox? Check the <b>Promotions</b> tab or spam. Type the code here, or tap the link in the email.</div>
          <form id="codeForm"><label for="code">Sign-in code</label>
          <input id="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9 ]*" maxlength="7" required style="font-size:1.5rem;letter-spacing:.3em;max-width:12rem">
          <p><button class="btn btn-gold" type="submit">Sign in</button> <span id="codeMsg"></span></p></form>`;
        $("#code").focus();
        $("#codeForm").addEventListener("submit", async (e2) => {
          e2.preventDefault();
          const b = e2.target.querySelector("button"); b.disabled = true; b.textContent = "Signing in…";
          let v; try { v = await api("verify", { email, code: $("#code").value.replace(/\D/g, "") }); } catch (x) { v = { ok: false, error: "Couldn't reach the server. Try again." }; }
          if (v.ok) { store.set("session", v.session); store.set("email", v.email); location.reload(); return; }
          b.disabled = false; b.textContent = "Sign in";
          $("#codeMsg").innerHTML = `<span class="alert err" style="display:inline-block">${esc(v.error)}</span>`;
        });
      });
      return;
    }
    signin.hidden = true;
    box.innerHTML = `<p class="muted">Loading your teams…</p>`;
    const j = await api("teams");
    if (!j.ok) { box.innerHTML = `<div class="alert err">${esc(j.error)}</div>`; if (!store.get("session")) setTimeout(() => location.reload(), 1500); return; }
    store.set("myfids", j.teams.filter((t) => t.fid).map((t) => t.fid).join(","));
    const wk = openWeek();
    box.innerHTML = `
      <p class="small muted">Signed in as <b>${esc(j.email)}</b> · <a href="#" id="out">Sign out</a></p>
      ${wk ? `<p><b>${esc(wk.round)}</b> lineups lock <b>${fmtET(wk.lock)}</b> <span class="muted">(${countdownText(new Date(wk.lock))} left)</span></p>` : `<p class="muted">The contest is over — thanks for playing!</p>`}
      ${j.teams.length ? j.teams.map((t) => `
        <div class="team-card">
          <h3 style="margin-top:8px">${esc(t.name)}
            ${!t.paid ? '<span class="pill">Awaiting payment</span>' : !t.ready ? '<span class="pill">Goes live after Week 16</span>' : t.saved ? '<span class="pill paid">Lineup set</span>' : wk ? '<span class="pill used">No lineup yet</span>' : ""}</h3>
          ${t.saved ? `<p class="small muted">Saved ${fmtET(t.saved.at)}</p>` : ""}
          <p>${t.ready && wk ? `<a class="btn btn-gold" href="lineup.html?f=${encodeURIComponent(t.fid)}">${t.saved ? "Edit lineup" : "Set lineup"}</a> ` : ""}
             ${t.fid ? `<a class="btn btn-outline" href="used.html?f=${encodeURIComponent(t.fid)}">Used players</a>` : ""}</p>
        </div>`).join("") : `<div class="alert info">No teams found for this email.</div>`}
      <p><a class="btn btn-teal" href="live.html">Live scoring</a></p>`;
    $("#out").addEventListener("click", async (e) => { e.preventDefault(); await api("logout"); store.set("session", null); store.set("myfids", null); location.reload(); });
  }

  /* ---------------- Lineup builder ---------------- */
  async function lineup() {
    const fid = new URLSearchParams(location.search).get("f");
    const box = $("#builder");
    if (!store.get("session")) { box.innerHTML = `<div class="alert info">Please <a href="myteams.html">sign in</a> first.</div>`; return; }
    let wk = openWeek();
    if (!wk) { box.innerHTML = `<div class="alert info">All lineups are locked. Follow along on <a href="live.html">Live scoring</a>.</div>`; return; }
    const [tj, pool, used] = await Promise.all([
      api("teams"),
      getJSON(apiUrl(`pool?w=${wk.mflWeek}`)).catch(() => null),
      getJSON("data/used.json").catch(() => ({ teams: {} })),
    ]);
    if (!tj.ok) { box.innerHTML = `<div class="alert err">${esc(tj.error)}</div>`; return; }
    if (tj.week && tj.week.lock) wk = { ...wk, lock: tj.week.lock };   // the server's lock (MFL's first kickoff) wins
    const team = tj.teams.find((t) => t.fid === fid && t.ready);
    if (!team) { box.innerHTML = `<div class="alert err">That team isn’t ready or isn’t on your account. <a href="myteams.html">Back to My Teams</a></div>`; return; }
    if (!pool || !pool.players) { box.innerHTML = `<div class="alert err">Couldn’t load this week’s players. Please refresh in a minute.</div>`; return; }
    $("#teamName").textContent = team.name;
    $("#round").textContent = wk.round;
    const lockAt = new Date(wk.lock);
    const tick = () => { const el = $("#lockIn"); if (el) el.textContent = countdownText(lockAt); }; tick(); setInterval(tick, 30000);
    $("#lockAt").textContent = fmtET(wk.lock);

    const byId = {}; pool.players.forEach((p) => (byId[p.id] = p));
    const usedMap = {}; ((used.teams || {})[fid] || { used: [] }).used.forEach((u) => u.pid && (usedMap[u.pid] = u.week));
    const fits = (slot, p) => slot === "FLEX" ? ["RB", "WR", "TE"].includes(p.pos) : p.pos === slot;
    const lineup = C.slots.map((slot) => ({ slot, id: null }));
    // pre-fill with the saved lineup
    ((team.saved && team.saved.starters) || []).forEach((id) => {
      const p = byId[id]; if (!p) return;
      const i = lineup.findIndex((s) => !s.id && s.slot === p.pos);
      const j = i >= 0 ? i : lineup.findIndex((s) => !s.id && fits(s.slot, p));
      if (j >= 0) lineup[j].id = id;
    });
    let active = lineup.findIndex((s) => !s.id); if (active < 0) active = 0;
    let q = "";
    const tag = (p) => `${esc(p.team)} ${p.home ? "vs" : "@"} ${esc(p.opp)}`;
    const short = (p) => p.pos === "Def" ? p.team : p.name.replace(/^(\S)\S*\s+/, "$1. ");
    function drawSlots() {
      $("#slots").innerHTML = lineup.map((s, i) => {
        const p = s.id && byId[s.id];
        return `<button type="button" class="chipslot ${i === active ? "on" : ""} ${p ? "full" : ""}" data-i="${i}" aria-label="${s.slot}${p ? ": " + esc(p.name) : ", empty"}">
          <span class="cs-pos">${s.slot === "Def" ? "DEF" : s.slot}</span>
          <span class="cs-name">${p ? esc(short(p)) : "+"}</span>
        </button>`;
      }).join("");
      const cur = lineup[active], cp = cur.id && byId[cur.id];
      $("#current").innerHTML = cp
        ? `<b>${cur.slot === "Def" ? "DEF" : cur.slot}:</b> ${esc(cp.name)} <span class="muted small">${tag(cp)}</span> <button type="button" class="linkbtn" id="clearSlot">Remove</button>`
        : `<b>${cur.slot === "Def" ? "DEF" : cur.slot}:</b> <span class="muted">empty — pick below</span>`;
      const el = $("#slots").children[active]; if (el && el.scrollIntoView) el.scrollIntoView({ block: "nearest", inline: "center" });
      const n = lineup.filter((s) => s.id).length;
      $("#count").textContent = `${n} of ${lineup.length} picked`;
      $("#saveBtn").textContent = n < lineup.length ? `Save partial lineup (${n}/9)` : "Save lineup";
    }
    function drawList() {
      const slot = lineup[active].slot;
      const picked = new Set(lineup.map((s) => s.id).filter(Boolean));
      const list = pool.players.filter((p) => fits(slot, p) && (!q || (p.name + " " + p.team).toLowerCase().includes(q))).slice(0, 80);
      $("#listTitle").textContent = `Pick a ${slot === "Def" ? "defense" : slot === "FLEX" ? "FLEX (RB / WR / TE)" : slot}`;
      $("#players").innerHTML = list.map((p) => {
        const u = usedMap[p.id], inLine = picked.has(p.id);
        return `<button type="button" class="prow" data-id="${p.id}" ${u || inLine ? "disabled" : ""}>
          <span><b>${esc(p.name)}</b> <span class="muted small">${esc(p.pos)} · ${tag(p)}</span>
            ${p.injury ? `<span class="pill used">${esc(p.injury)}</span>` : ""}</span>
          <span class="small">${u ? `<span class="pill">Used ${esc(u)}</span>` : inLine ? '<span class="pill paid">In lineup</span>' : p.proj != null ? p.proj.toFixed(1) + " proj" : ""}</span>
        </button>`;
      }).join("") || `<p class="muted">No players match.</p>`;
    }
    $("#slots").addEventListener("click", (e) => {
      const b = e.target.closest("[data-i]"); if (b) { active = +b.dataset.i; drawSlots(); drawList(); }
    });
    $("#current").addEventListener("click", (e) => {
      if (e.target.id === "clearSlot") { lineup[active].id = null; drawSlots(); drawList(); }
    });
    $("#players").addEventListener("click", (e) => {
      const b = e.target.closest("[data-id]"); if (!b || b.disabled) return;
      lineup[active].id = b.dataset.id;
      const next = lineup.findIndex((s) => !s.id);
      if (next >= 0) active = next;
      drawSlots(); drawList();
      $("#players").scrollTop = 0;
    });
    $("#search").addEventListener("input", (e) => { q = e.target.value.trim().toLowerCase(); drawList(); });
    $("#saveBtn").addEventListener("click", async () => {
      const ids = lineup.map((s) => s.id).filter(Boolean);
      const msg = $("#saveMsg");
      const empty = lineup.filter((s) => !s.id).map((s) => s.slot.label || s.slot.pos || s.slot);
      if (!ids.length) { msg.innerHTML = `<div class="alert err">Pick at least one player.</div>`; return; }
      if (empty.length && !confirm(`Save with ${empty.length} empty spot${empty.length > 1 ? "s" : ""} (${empty.join(", ")})? Empty spots score 0. You can fill them any time before the lock.`)) return;
      if (new Date() >= lockAt) { msg.innerHTML = `<div class="alert err">Lineups are locked.</div>`; return; }
      const btn = $("#saveBtn"); btn.disabled = true; btn.textContent = "Sending to MyFantasyLeague…";
      const j = await api("lineup", { fid, week: wk.mflWeek, starters: ids, names: ids.map((id) => byId[id].name + " (" + byId[id].pos + ", " + byId[id].team + ")") });
      btn.disabled = false; drawSlots();
      if (!j.ok && /lineup is open now/i.test(j.error || "")) {   // this page has an old week cached: refresh it
        try { sessionStorage.removeItem("tpc_cfg"); } catch (e) {}
        msg.innerHTML = `<div class="alert err">${esc(j.error)} Reloading…</div>`;
        setTimeout(() => location.reload(), 1500); return;
      }
      msg.innerHTML = j.ok
        ? `<div class="alert ok"><b>Saved.</b> MyFantasyLeague accepted this lineup at ${fmtET(j.savedAt || new Date())}. A receipt is on its way to your email. You can change it until the lock.</div>`
        : `<div class="alert err">${esc(j.error)}</div>`;
      const others = tj.teams.filter((t) => t.fid !== fid && t.ready && t.paid);
      if (j.ok && others.length) {
        msg.insertAdjacentHTML("beforeend", `<div class="how"><b>Use this lineup on your other teams?</b>
          <p class="small muted">Each team is checked on its own: anyone that team already used is refused, and you can fix it from My Teams.</p>
          ${others.map((t) => `<label style="display:block"><input type="checkbox" class="cp" value="${esc(t.fid)}" checked> ${esc(t.name)}${t.saved ? ' <span class="small muted">(replaces its saved lineup)</span>' : ""}</label>`).join("")}
          <p><button class="btn btn-teal" id="copyBtn">Copy lineup</button></p><div id="copyMsg"></div></div>`);
        $("#copyBtn").addEventListener("click", async () => {
          const cb = $("#copyBtn"); cb.disabled = true;
          const out = [];
          for (const box2 of document.querySelectorAll(".cp:checked")) {
            const t = others.find((x) => x.fid === box2.value);
            const r = await api("lineup", { fid: t.fid, week: wk.mflWeek, starters: ids, names: ids.map((id) => byId[id].name + " (" + byId[id].pos + ", " + byId[id].team + ")") });
            out.push(r.ok ? `<div class="alert ok">✓ ${esc(t.name)}: saved</div>` : `<div class="alert err">✗ ${esc(t.name)}: ${esc(r.error)} <a href="lineup.html?f=${encodeURIComponent(t.fid)}">Edit</a></div>`);
          }
          $("#copyMsg").innerHTML = out.join("") || `<p class="small muted">No teams picked.</p>`;
          cb.disabled = false;
        });
      }
    });
    box.hidden = false;
    drawSlots(); drawList();
  }

  /* ---------------- Champions ---------------- */
  async function champions() {
    const box = $("#champs");
    const j = await getJSON("data/champions.json").catch(() => ({ seasons: [] }));
    const s = j.seasons || [];
    if (!s.length) { box.innerHTML = `<div class="alert info">The champions list is coming soon.</div>`; return; }
    const top = s[0];
    box.innerHTML = `
      <div class="promo" style="margin-bottom:16px"><div class="promo-tag">${esc(top.season)} CHAMPION</div>
        <h3 style="margin:6px 0">${esc(top.team)}</h3><p>${esc(top.owner || "")}${top.points ? " · " + esc(top.points) + " pts" : ""}${top.prize ? " · won " + money(top.prize) : ""}</p></div>
      ${(() => { const P = s.some((x) => x.points), R = s.some((x) => x.runnerUp);
        return `<table class="tbl"><thead><tr><th>Season</th><th>Champion</th>${P ? '<th class="num">Points</th>' : ""}${R ? "<th>Runner-up</th>" : ""}</tr></thead><tbody>
      ${s.map((x) => `<tr><td>${esc(x.season)}</td><td><b>${esc(x.team)}</b>${x.owner ? `<br><span class="small muted">${esc(x.owner)}</span>` : ""}</td>${P ? `<td class="num">${esc(x.points || "")}</td>` : ""}${R ? `<td>${esc(x.runnerUp || "")}</td>` : ""}</tr>`).join("")}`; })()}
      </tbody></table>
      ${s.some((x) => x.entries) ? `<p class="small muted">Field sizes: ${s.filter((x) => x.entries).map((x) => esc(x.season) + ": " + esc(x.entries)).join(" · ")}</p>` : ""}`;
  }
  function rules() {
    const f = (d) => new Date(d).toLocaleString("en-US", { timeZone: "America/New_York", weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) + " ET";
    const l = $("#locks"); if (l) l.innerHTML = C.weeks.map((w) => `<tr><td>${esc(w.round)}</td><td>${f(w.lock)}</td></tr>`).join("");
    payoutWidget($("#payouts"), 225);
  }

  /* ---------------- Live scoring ---------------- */
  async function live() {
    const box = $("#live");
    const wk = liveWeek();
    if (!wk) {
      box.innerHTML = `<div class="alert info">Live scoring starts at the Wild Card kickoff, ${fmtET(C.weeks[0].lock)}.</div>`;
      if (!DEMO) return;
    }
    const week = wk || C.weeks[0];
    $("#liveRound").textContent = week.round;
    const idx = C.weeks.indexOf(week);
    const st = await getJSON("data/standings.json").catch(() => ({ teams: [] }));
    const prior = {}; (st.teams || []).forEach((t) => (prior[t.fid] = (t.weekly || []).slice(0, idx).reduce((a, b) => a + (b || 0), 0)));
    const mine = new Set((store.get("myfids") || "").split(",").filter(Boolean));
    let open = null, data = null;
    const left = (s) => (s <= 0 ? "Final" : s >= 3600 ? "Not started" : Math.ceil(s / 60) + " min left");
    function draw() {
      if (!data || !data.teams) return;
      const q = ($("#lq").value || "").toLowerCase();
      const rows = data.teams.map((t) => ({ ...t, total: (prior[t.fid] || 0) + t.score }))
        .sort((a, b) => b.total - a.total);
      let r = 0, last = null;
      rows.forEach((t, i) => { if (t.total !== last) { r = i + 1; last = t.total; } t.rank = r; });
      const top = Math.max(...rows.map((t) => t.score));
      box.innerHTML = `<p class="small muted">Updated ${fmtET(data.updated)} · refreshes every minute${DEMO ? " · sample data" : ""}</p>
        <div class="scroll"><table class="tbl"><thead><tr><th>#</th><th>Team</th><th class="num">${esc(week.short)}</th><th class="num">Total</th></tr></thead><tbody>
        ${rows.filter((t) => !q || t.name.toLowerCase().includes(q)).map((t) => `
          <tr class="${mine.has(t.fid) ? "me" : ""} clickable" data-f="${t.fid}">
            <td>${t.rank}</td><td>${esc(t.name)} ${t.score === top && top > 0 ? '<span class="pill paid">High score</span>' : ""}
              <div class="small muted">${t.playing ? t.playing + " playing · " : ""}${t.yetToPlay ? t.yetToPlay + " yet to play" : t.playing ? "" : "done"}</div></td>
            <td class="num"><b>${t.score.toFixed(2)}</b></td><td class="num">${t.total.toFixed(2)}</td></tr>
          ${open === t.fid ? `<tr><td colspan="4"><div class="chips">${t.players.map((p) => `<span class="chip"><b>${esc(p.pos)}</b>${esc(p.name)} <span class="muted">${esc(p.team)}</span> · ${p.score.toFixed(1)} <span class="muted small">${left(p.left)}</span></span>`).join("") || '<span class="muted">No starters</span>'}</div></td></tr>` : ""}`).join("")}
        </tbody></table></div>`;
    }
    box.addEventListener("click", (e) => { const tr = e.target.closest("[data-f]"); if (tr) { open = open === tr.dataset.f ? null : tr.dataset.f; draw(); } });
    $("#lq").addEventListener("input", draw);
    async function load() {
      try { data = await getJSON(apiUrl(`live?w=${week.mflWeek}`)); draw(); }
      catch (e) { box.innerHTML = `<div class="alert err">Live scores are unavailable right now. Retrying…</div>`; }
    }
    await load(); setInterval(load, 60000);
  }

  /* ---------------- Boot ---------------- */
  // Dates come from the backend (one source of truth); config.js values are only the fallback
  async function loadDates() {
    if (DEMO) return;
    let j = null;
    try { j = JSON.parse(sessionStorage.getItem("tpc_cfg") || "null"); } catch (e) {}
    if (!j || Date.now() - j.t > 600000) {
      try { const r = await fetch(C.registerEndpoint + "?action=config"); j = { t: Date.now(), d: await r.json() }; sessionStorage.setItem("tpc_cfg", JSON.stringify(j)); } catch (e) { return; }
    }
    const d = j.d || {};
    // the backend's weeks win (this is also how test mode swaps in a regular-season week)
    if (Array.isArray(d.weeks) && d.weeks.length)
      C.weeks = d.weeks.map((w) => ({ ...(C.weeks.find((y) => y.mflWeek === w.mflWeek) || { short: w.round }), ...w }));
    (d.drawings || []).forEach((w) => { const x = (C.drawings || []).find((y) => y.id === w.id); if (x) { if (w.deadline) x.deadline = w.deadline; if (w.drawAt) x.drawAt = w.drawAt; } });
    if (d.referralCap) C.referralCap = d.referralCap;
  }
  document.addEventListener("DOMContentLoaded", async () => {
    await Promise.race([loadDates(), new Promise((r) => setTimeout(r, 2500))]);
    chrome();
    const page = document.body.dataset.page;
    ({ "index.html": home, "register.html": register, "standings.html": standings, "used.html": used, "myteams.html": myteams, "free.html": free, "lineup.html": lineup, "live.html": live, "rules.html": rules, "champions.html": champions }[page] || (() => {}))();
    document.querySelectorAll("[data-leaguesafe]").forEach((a) => (a.href = C.leagueSafeUrl));
    document.querySelectorAll("[data-fee]").forEach((e) => (e.textContent = money(C.entryFee)));
  });
  window.TPCUtil = { baseEmail, sha256, weeklyPrize };
})();
