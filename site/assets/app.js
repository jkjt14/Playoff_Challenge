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
  // On phones only these show in the menu; the rest sit behind "More"
  const PRIMARY = new Set(["register.html", "myteams.html", "live.html", "standings.html"]);
  function chrome() {
    const page = document.body.dataset.page || "index.html";
    const mode = document.body.dataset.hero || "big";
    const big = mode !== "small" && mode !== "none";
    const top = document.createElement("div");
    top.innerHTML = `
      <header class="hero ${big ? "hero-big" : "hero-small"}" ${mode === "none" ? "hidden" : ""}>
        <div class="snow" aria-hidden="true"></div>
        <div class="hero-in">
          <div class="hero-text">
            <h1><a href="index.html">The Playoff Challenge</a></h1>
            <p class="tag">Use him once. Choose wisely.</p>
            ${big ? `<p class="sub">One-and-done NFL playoff fantasy. A new lineup every round, Wild Card to Super Bowl.</p>
            <p class="hero-btns"><a class="btn btn-gold" href="register.html">REGISTER · $${C.entryFee}</a><a class="btn btn-ghost" href="#how">How it works</a></p>` : ""}
          </div>
          <a class="hero-banner" href="${big ? "register.html" : "champions.html"}" aria-label="${C.season} champion: your team? ${big ? "Register" : "Hall of Champions"}">${bannerSVG({ season: C.season, team: "Your team?" }, 0, [0])}</a>
        </div>
      </header>
      <nav class="top" aria-label="Main"><div class="wrap">
        ${PAGES.map(([h, t]) => `<a href="${h}" class="${h === page ? "active" : ""} ${PRIMARY.has(h) || h === page ? "" : "sec"}">${t}</a>`).join("")}
        <button type="button" class="more" aria-expanded="false">More ▾</button>
      </div></nav>`;
    document.body.prepend(...top.children);
    const nav = $("nav.top"), more = $(".more", nav);
    more.addEventListener("click", () => { const o = nav.classList.toggle("open"); more.setAttribute("aria-expanded", o); more.textContent = o ? "Less ▴" : "More ▾"; });
    const f = document.createElement("footer");
    f.innerHTML = `© ${new Date().getFullYear()} The Playoff Challenge · Fan-run contest. Not affiliated with the NFL, MyFantasyLeague or LeagueSafe.<br>
      Questions? <a href="mailto:${C.contactEmail}">${C.contactEmail}</a> · <a href="champions.html">Hall of Champions</a> · <a href="free.html">Free drawing entry</a> · <a href="privacy.html">Privacy</a>`;
    document.body.append(f);
  }

  /* ---------------- Helpers ---------------- */
  function weeklyPrize(entries) {
    let p = C.weeklyPrizeTiers[0].prize;
    for (const t of C.weeklyPrizeTiers) if (entries >= t.min) p = t.prize;
    return p;
  }
  // Final payout table for a given number of paid entries.
  // Built up one entry at a time, so NO prize ever goes down as more teams join:
  //  - the target is the approved tier table (config.js payoutTiers), blended smoothly between tiers,
  //    paying about the top 10% of the field;
  //  - each new entry's money is added toward that target, never taken from anyone;
  //  - a new paid place opens about every 10 entries, starting at the entry fee and filling to $50 first.
  const netPool = (n) => Math.max(0, n * C.entryFee - weeklyPrize(n) * 4 - (C.ringCost || 0));   // a fixed amount, so prizes still never drop
  function payTarget(n) {
    const ts = C.payoutTiers; let i = 0;
    while (i + 1 < ts.length && n >= ts[i + 1].min) i++;
    const A = ts[i].pct, B = ts[i + 1] ? ts[i + 1].pct : A;
    const f = ts[i + 1] ? Math.max(0, (n - ts[i].min) / (ts[i + 1].min - ts[i].min)) : 0;
    const L = Math.max(A.length, B.length);
    let p = Array.from({ length: L }, (_, k) => (A[k] || 0) * (1 - f) + (B[k] || 0) * f);
    p = p.slice(0, Math.min(L, Math.max(3, Math.round(n * 0.1))));
    const s = p.reduce((a, b) => a + b, 0);
    return p.map((x) => netPool(n) * x / s);
  }
  function wholeDollars(t) {
    const r = t.map(Math.floor);
    r[0] += Math.round(t.reduce((a, b) => a + b, 0)) - r.reduce((a, b) => a + b, 0);
    return r;
  }
  function share(d, w) {                       // split d whole dollars by weights (largest remainder)
    const W = w.reduce((a, b) => a + b, 0), raw = w.map((x) => d * x / W), fl = raw.map(Math.floor);
    let left = d - fl.reduce((a, b) => a + b, 0);
    raw.map((x, i) => [x - fl[i], i]).sort((a, b) => b[0] - a[0] || a[1] - b[1]).slice(0, left).forEach(([, i]) => fl[i]++);
    return fl;
  }
  const payCache = {};
  function payRows(N) {
    const START = 25, MIN = 2 * C.entryFee;
    if (N <= START) return wholeDollars(payTarget(Math.max(1, N)));
    if (payCache[N]) return payCache[N];
    let r = wholeDollars(payTarget(START));
    for (let n = START + 1; n <= N; n++) {
      let d = netPool(n) - netPool(n - 1);
      const t = payTarget(n), last = r[r.length - 1];
      if (last < MIN) { const g = Math.min(d, MIN - last); r[r.length - 1] += g; d -= g; }
      else if (r.length < t.length && d >= C.entryFee) { r.push(d); d = 0; }
      if (d > 0) {
        const def = r.map((x, k) => Math.max(0, (t[k] || 0) - x));
        const add = share(d, def.some((v) => v > 0) ? def : r.map((_, k) => t[k] || 1));
        r = r.map((x, i) => x + add[i]);
      }
    }
    return (payCache[N] = r);
  }
  function payouts(entries) {
    const n = Math.max(1, entries || 1);
    const rows = payRows(n), net = netPool(n);
    return { pool: n * C.entryFee, weekly: weeklyPrize(n), net, rows, pct: rows.map((x) => Math.round(1000 * x / net) / 10) };
  }
  function ord(i) { const s = ["th", "st", "nd", "rd"], v = i % 100; return i + (s[(v - 20) % 10] || s[v] || s[0]); }
  function payoutHTML(entries) {
    const p = payouts(entries), out = [];
    for (let i = 0; i < p.rows.length; i++) {
      let j = i; while (j + 1 < p.rows.length && p.rows[j + 1] === p.rows[i] && p.pct[j + 1] === p.pct[i]) j++;
      out.push(`<tr><td>${i === j ? ord(i + 1) : ord(i + 1) + "–" + ord(j + 1)}</td><td class="num">${p.pct[i]}%</td><td class="num">${money(p.rows[i])}${i === j ? "" : " each"}</td></tr>`);
      i = j;
    }
    return `<p class="small">With <b>${entries}</b> paid entries: pool <b>${money(p.pool)}</b> · weekly high score <b>${money(p.weekly)}</b> × 4 · champion’s ring <b>${money(C.ringCost || 0)}</b> · final prizes <b>${money(p.net)}</b> to the top <b>${p.rows.length}</b></p>
      <table class="tbl"><thead><tr><th>Finish</th><th class="num">Share</th><th class="num">Prize</th></tr></thead><tbody>${out.join("")}</tbody></table>`;
  }
  const ENTRY_STEPS = Array.from({ length: 20 }, (_, i) => (i + 1) * 25);   // 25, 50, … 500
  // past seasons' field sizes, newest first: [{ n: 39, year: "2025" }, …]
  const pastFields = () => Object.entries(C.pastEntries || {}).map(([year, n]) => ({ year, n: +n })).filter((x) => x.n > 0).sort((a, b) => b.year - a.year);
  const lastYearN = () => (pastFields()[0] || {}).n || 225;
  const fieldLabel = (m) => { const ys = pastFields().filter((x) => x.n === m).map((x) => x.year); return ys.length ? `${m} (${ys.join(", ")})` : `${m}`; };
  const fieldOptions = (extra = []) => [...new Set([...ENTRY_STEPS, ...pastFields().map((x) => x.n), ...extra].filter(Boolean))].sort((a, b) => a - b);
  const roundUp25 = (n) => Math.min(500, Math.max(25, Math.ceil(n / 25) * 25));
  function payoutWidget(el, start) {
    if (!el) return;
    const marks = fieldOptions([start]);
    el.innerHTML = `<label for="pe" class="small">Show payouts for <select id="pe">${marks.map((m) => `<option value="${m}" ${m === start ? "selected" : ""}>${fieldLabel(m)}</option>`).join("")}</select> paid entries</label><div id="pt"></div>`;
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
      b.textContent = "Preview: showing sample data until the MFL league goes live.";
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
    $("#fee").textContent = money(C.entryFee);
    $("#max").textContent = C.maxEntriesPerPerson;
    $("#st-a").textContent = money(C.entryFee);
    $("#st-c").textContent = money(C.weeklyPrizeTiers[0].prize) + "+";
    const lsLinks = document.querySelectorAll("[data-leaguesafe]");
    lsLinks.forEach((a) => (a.href = C.leagueSafeUrl));
    const tiers = $("#tiers");
    if (tiers) tiers.innerHTML = C.weeklyPrizeTiers.map((t, i) => {
      const next = C.weeklyPrizeTiers[i + 1];
      return `<tr><td>${t.min}${next ? "–" + (next.min - 1) : "+"}</td><td class="num">${money(t.prize)}</td></tr>`;
    }).join("");
    payoutWidget($("#payouts"), lastYearN());
    prizeTeaser(lastYearN());
    champTeaser();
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
      if (n >= (C.showCountsAt || 0)) {          // real numbers once the field is big enough to brag about
        // the live pool leads; it only grows from here
        $("#st-a").textContent = money(n * C.entryFee); $("#st-al").textContent = "Prize pool so far";
        $("#st-a").closest(".stat").classList.add("lead");
        $("#st-b").textContent = n; $("#st-bl").textContent = "Teams in";
        prizeTeaser(n);                         // default the estimate to the real field, rounded up to 25
        const now1 = $("#pz-now"); if (now1) { now1.hidden = false; now1.innerHTML = `First place with today's ${n} teams: <b>${money(payouts(n).rows[0])}</b>. It only goes up.`; }
      }
      const rec = (s.recent || []).filter(Boolean);
      if (rec.length >= 3 && regOpen) { const j = $("#joined"); j.hidden = false; j.innerHTML = `<b>Just joined:</b> ${rec.map(esc).join(" · ")}`; }
      $("#st-c").textContent = money(weeklyPrize(n));
    } catch (e) { /* stats optional */ }
  }
  // "Win $X if N teams enter" — the visitor picks N (steps of 25); it stays in step with the full table
  function prizeTeaser(n) {
    const sel = $("#pz-n"); if (!sel) return;
    if (!pastFields().some((x) => x.n === n)) n = roundUp25(n);
    if (!sel.options.length) {
      sel.innerHTML = fieldOptions().map((m) => `<option value="${m}">${fieldLabel(m)}</option>`).join("");
      const show = (v) => { $("#pz-1st").textContent = money(payouts(v).rows[0]); };
      sel.addEventListener("change", () => {
        const v = +sel.value; show(v);
        const pe = $("#pe"); if (pe && +pe.value !== v) { pe.value = v; pe.dispatchEvent(new Event("change")); }
      });
      document.addEventListener("change", (e) => { if (e.target.id === "pe" && +sel.value !== +e.target.value) { sel.value = e.target.value; show(+sel.value); } });
    }
    sel.value = n; sel.dispatchEvent(new Event("change"));
  }
  async function champTeaser() {
    const box = $("#champ-tease"); if (!box) return;
    try {
      const s = (await getJSON("data/champions.json")).seasons || [];
      if (!s.length) return;
      $("#ct-art").innerHTML = bannerSVG(s[0], 0, s);
      $("#ct-name").textContent = champName(s[0]);
      $("#ct-sub").textContent = `${s[0].season} champion · ${s.length} banners since ${s[s.length - 1].season}. Will your team hang the next one?`;
      box.hidden = false;
    } catch (e) {}
  }

  /* ---------------- Register ---------------- */
  function register() {
    const form = $("#reg"), teams = $("#teams"), countSel = $("#count");
    for (let i = 1; i <= C.maxEntriesPerPerson; i++) countSel.insertAdjacentHTML("beforeend", `<option value="${i}">${i} ${i === 1 ? "entry" : "entries"}, ${money(i * C.entryFee)}</option>`);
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
    if (clean(qs.get("e"))) $("#email").value = $("#email2").value = clean(qs.get("e")).trim().toLowerCase();
    const c = +qs.get("c");
    if (c >= 1 && c <= C.maxEntriesPerPerson) countSel.value = String(c);
    // where they came from: a link's ?src= (kept across pages) wins, otherwise their answer to "How did you hear"
    let srcParam = (qs.get("src") || "").slice(0, 30);
    try { if (srcParam) localStorage.setItem("tpc_src", srcParam); else srcParam = localStorage.getItem("tpc_src") || ""; } catch (e) {}
    const SRC_ALIAS = { ls: "leaguesafe", leaguesafe: "leaguesafe", mc: "email", mailchimp: "email" };
    if (SRC_ALIAS[srcParam.toLowerCase()] && $("#heard")) $("#heard").value = SRC_ALIAS[srcParam.toLowerCase()];
    const src = { get value() { const h = $("#heard") ? $("#heard").value : ""; return (srcParam && !SRC_ALIAS[srcParam.toLowerCase()] ? srcParam : h || srcParam).slice(0, 30); } };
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
      const em1 = $("#email").value.trim().toLowerCase(), em2 = $("#email2").value.trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(em1)) { msg.innerHTML = `<div class="alert err">Please enter a valid email.</div>`; $("#email").focus(); return; }
      if (em1 !== em2) { msg.innerHTML = `<div class="alert err">The two emails don't match. Check for a typo, since this is the email you'll sign in with.</div>`; $("#email2").focus(); return; }
      if (teamList.some((t) => !t.name)) { msg.innerHTML = `<div class="alert err">Give every team a name.</div>`; return; }
      if (new Set(teamList.map((t) => t.name.toLowerCase())).size !== teamList.length) { msg.innerHTML = `<div class="alert err">Each team needs its own name.</div>`; return; }
      if (!$("#agree").checked) { msg.innerHTML = `<div class="alert err">Please confirm you're 18+ and agree to the rules.</div>`; return; }
      const payload = {
        name: $("#name").value.trim(), email: $("#email").value.trim().toLowerCase(),
        payEmail: $("#email").value.trim().toLowerCase(), lsName: $("#lsName").value.trim(),
        entries: teamList.length, teams: teamList, referrer: $("#referrer").value.trim(),
        state: $("#state").value, src: src.value, ts: new Date().toISOString(), hp: $("#website").value,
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
        else { msg.innerHTML = `<div class="alert err">${esc(e.message)}. Please try again or email ${esc(C.contactEmail)}.</div>`; btn.disabled = false; btn.textContent = "Save my entries"; }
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
        if (e.message === "preview") $("#freeForm").innerHTML = `<div class="alert ok">Preview mode. On the live site this saves your free ticket.</div>`;
        else { msg.innerHTML = `<div class="alert err">${esc(e.message)}</div>`; btn.disabled = false; }
      }
    });
  }

  /* ---------------- Text a friend ---------------- */
  function setupShare() {
    const site = location.origin && location.origin.startsWith("http") ? location.origin : "https://theplayoffchallenge.com";
    const reg = ($("#regId") && $("#regId").textContent) || "";
    const link = site + "/register.html" + (/^TPC\d{4}-/.test(reg) ? "?ref=" + encodeURIComponent(reg) : "");
    const msg = `I'm in The Playoff Challenge, one-and-done NFL playoff fantasy. New lineup every playoff week, each player once. $${C.entryFee}/entry and the prize pool is held by LeagueSafe. Join me: ${link}`;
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
    try { d = await getJSON("data/standings.json"); } catch (e) { d = { demo: true }; }
    const preWC = new Date() < new Date(C.weeks[0].lock);   // test-league data never shows before the real Wild Card lock
    if (preWC || d.demo || !(d.teams || []).length) {          // no sample teams in public: real standings start at Wild Card
      box.innerHTML = `<div class="alert info">Standings appear here once Wild Card weekend kicks off, ${fmtET(C.weeks[0].lock)}.</div>`;
      $("#winners").innerHTML = `<tr><td colspan="3" class="muted">No completed weeks yet.</td></tr>`; $("#q").hidden = true; return;
    }
    $("#upd").textContent = d.updated ? "Updated " + fmtET(d.updated) : "";
    const wk = d.weeks || ["WC", "DIV", "CONF", "SB"];
    const rows = [...d.teams].sort((a, b) => b.total - a.total);
    const mine = new Set((store.get("myfids") || "").split(",").filter(Boolean));
    let only = null, gname = "";
    const draw = (q = $("#q").value || "") => {
      q = q.toLowerCase();
      let rank = 0, last = null;
      const pool = only ? rows.filter((t) => only.has(t.fid)) : rows;
      box.innerHTML = `${only ? `<p class="small"><b>${esc(gname)}</b> · ${pool.length} team${pool.length === 1 ? "" : "s"} · ranks within the group, overall place in grey</p>` : ""}<div class="scroll"><table class="tbl"><thead><tr><th>#</th><th>Team</th>${wk.map((w) => `<th class="num">${w}</th>`).join("")}<th class="num">Total</th></tr></thead><tbody>
        ${pool.map((t, i) => { if (t.total !== last) { rank = i + 1; last = t.total; } return { t, rank }; })
          .filter(({ t }) => !q || t.name.toLowerCase().includes(q))
          .map(({ t, rank }) => `<tr class="${mine.has(t.fid) ? "me" : ""}"><td>${rank <= 3 ? `<span class="medal m${rank}">${rank}</span>` : rank}${only ? ` <span class="small muted">${overall[t.fid]}</span>` : ""}</td><td>${esc(t.name)}${mine.has(t.fid) ? ' <span class="pill">You</span>' : ""}</td>${wk.map((_, i) => `<td class="num">${t.weekly[i] == null ? "–" : t.weekly[i].toFixed(1)}</td>`).join("")}<td class="num"><b>${t.total.toFixed(1)}</b></td></tr>`).join("")}
      </tbody></table></div>`;
    };
    const overall = {}; { let r = 0, l = null; rows.forEach((t, i) => { if (t.total !== l) { r = i + 1; l = t.total; } overall[t.fid] = r; }); }
    draw();
    $("#q").addEventListener("input", (e) => draw(e.target.value));
    groupBar(box, (set, name) => { only = set; gname = name; draw(); });
    const ww = $("#winners");
    ww.innerHTML = (d.weeklyWinners || []).length
      ? d.weeklyWinners.map((w) => `<tr><td>${esc(w.week)}</td><td>${w.teams.map(esc).join(", ")}</td><td class="num">${w.score.toFixed(1)}</td></tr>`).join("")
      : `<tr><td colspan="3" class="muted">No completed weeks yet.</td></tr>`;
  }

  /* ---------------- Used players, most started, still available ---------------- */
  const POS_ORDER = ["QB", "RB", "WR", "TE", "Def"];
  const posLabel = (p) => (p === "Def" ? "Defense" : p);
  function ownedReport(d) {
    const box = $("#owned");
    const teams = Object.values(d.teams || {});
    const rounds = (d.rounds || ["WC", "DIV", "CONF", "SB"]).filter((r) => teams.some((t) => t.used.some((u) => u.week === r)));
    if (!rounds.length) { box.innerHTML = `<p class="muted">The first report appears when Wild Card lineups lock.</p>`; return; }
    let round = rounds[rounds.length - 1], pos = "";
    const draw = () => {
      const starters = teams.filter((t) => t.used.some((u) => u.week === round));
      const n = starters.length, count = {};
      starters.forEach((t) => [...new Map(t.used.filter((u) => u.week === round).map((u) => [u.pid, u])).values()]   // once per team
        .forEach((u) => { (count[u.pid] = count[u.pid] || { ...u, c: 0 }).c++; }));
      const list = Object.values(count).filter((p) => !pos || p.pos === pos).sort((a, b) => b.c - a.c || a.name.localeCompare(b.name)).slice(0, 25);
      box.innerHTML = `<div class="chips grp-bar">${rounds.map((r) => `<button type="button" class="chip ${r === round ? "on" : ""}" data-r="${r}">${r}</button>`).join("")}</div>
        <div class="chips grp-bar">${["", ...POS_ORDER].map((p) => `<button type="button" class="chip ${p === pos ? "on" : ""}" data-p="${p}">${p ? posLabel(p) : "All"}</button>`).join("")}</div>
        <p class="small muted">${n} team${n === 1 ? "" : "s"} set a ${esc(round)} lineup.</p>
        <div class="own">${list.map((p) => { const pct = Math.round((100 * p.c) / n); return `<div class="own-row"><span class="own-name"><b>${esc(p.name)}</b> <span class="muted small">${esc(p.pos)} · ${esc(p.nfl)}</span></span><span class="own-bar"><i style="width:${pct}%"></i></span><span class="own-pct">${pct}%</span></div>`; }).join("") || '<p class="muted">Nobody started one.</p>'}</div>`;
    };
    box.addEventListener("click", (e) => { const b = e.target.closest("button"); if (!b) return; if (b.dataset.r) round = b.dataset.r; if (b.dataset.p !== undefined) pos = b.dataset.p; draw(); });
    draw();
  }
  async function used() {
    const box = $("#used");
    let d;
    try { d = await getJSON("data/used.json"); } catch (e) { d = { demo: true }; }
    if (d.demo || new Date() < new Date(C.weeks[0].lock)) {
      $("#owned").innerHTML = `<p class="muted">The first report appears when Wild Card lineups lock, ${fmtET(C.weeks[0].lock)}.</p>`;
      box.innerHTML = `<p class="muted">Each team’s used and still-available players appear here once the playoff league opens after Week 16.</p>`;
      $("#team").closest("section").querySelector("label").hidden = true; $("#team").hidden = true; return;
    }
    ownedReport(d);
    $("#upd").textContent = d.updated ? "Updated " + fmtET(d.updated) : "";
    const teams = Object.entries(d.teams).map(([fid, t]) => ({ fid, ...t })).sort((a, b) => a.name.localeCompare(b.name));
    const sel = $("#team");
    const mine = new Set((store.get("myfids") || "").split(",").filter(Boolean));
    sel.innerHTML = `<option value="">Choose a team…</option>` + teams.map((t) => `<option value="${t.fid}">${esc(t.name)}${mine.has(t.fid) ? " (yours)" : ""}</option>`).join("");
    const pre = new URLSearchParams(location.search).get("f");
    // players eligible in the next round (NFL teams still playing), for the "still available" list
    const wk = openWeek();
    let pool = null;
    const getPool = async () => { if (pool || !wk) return pool; try { pool = (await getJSON(apiUrl(`pool?w=${wk.mflWeek}`))).players || []; } catch (e) { pool = []; } return pool; };
    const show = async (fid) => {
      const t = d.teams[fid];
      if (!t) { box.innerHTML = ""; return; }
      const by = {}; t.used.forEach((p) => (by[p.pos] = by[p.pos] || []).push(p));
      let html = `<h3>Used (${t.used.length})</h3>` + (t.used.length
        ? POS_ORDER.filter((pos) => by[pos]).map((pos) => `<p class="small" style="margin:8px 0 4px"><b>${posLabel(pos)}</b></p><div class="chips">${by[pos].map((p) => `<span class="chip"><b>${esc(p.week)}</b>${esc(p.name)} <span class="muted">${esc(p.nfl)}</span></span>`).join("")}</div>`).join("")
        : `<p class="muted">None yet. Every player is still available.</p>`);
      box.innerHTML = html + (wk ? `<p class="muted small">Loading who’s still available…</p>` : "");
      if (!wk) return;
      const usedIds = new Set(t.used.map((u) => u.pid));
      const left = (await getPool()).filter((p) => !usedIds.has(p.id));
      if (!left.length) { box.innerHTML = html; return; }
      const lb = {}; left.forEach((p) => (lb[p.pos] = lb[p.pos] || []).push(p));
      html += `<h3>Still available for ${esc(wk.round)}</h3><p class="small muted">Everyone on the NFL teams playing that round who this team hasn’t used, A–Z by NFL team.</p>` +
        POS_ORDER.filter((pos) => lb[pos]).map((pos) => {
          const ps = lb[pos].sort((a, b) => a.team.localeCompare(b.team) || a.name.localeCompare(b.name));
          return `<details class="avail"><summary>${posLabel(pos)} <span class="muted">(${ps.length})</span></summary><div class="chips">${ps.map((p) => `<span class="chip">${esc(p.name)} <span class="muted">${esc(p.team)}</span></span>`).join("")}</div></details>`;
        }).join("");
      box.innerHTML = html;
    };
    sel.addEventListener("change", () => show(sel.value));
    const start = pre && d.teams[pre] ? pre : [...mine].find((f) => d.teams[f]);
    if (start) { sel.value = start; show(start); }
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
  // Registered: Paid: Team live: Lineup set, so players can see where they stand without emailing.
  function teamSteps(t, wk) {
    const step = (done, label, note) => `<li class="${done ? "done" : "todo"}"><span class="tick">${done ? "✓" : ""}</span><b>${label}</b>${note ? `<span class="small muted">${note}</span>` : ""}</li>`;
    return `<ol class="tsteps">
      ${step(true, "Registered")}
      ${step(t.paid, "Paid", t.paid ? "" : "Waiting on LeagueSafe")}
      ${step(t.ready, "Team live", t.ready ? "" : t.paid ? "After Week 16" : "")}
      ${wk ? step(!!t.saved, "Lineup set", t.saved ? fmtET(t.saved.at) : t.ready ? `${esc(wk.round)}, by ${fmtET(wk.lock)}` : "") : ""}
    </ol>`;
  }

  // after the last lock: games are underway (no "contest is over" until the final week has been played)
  function lockedNote() {
    const lw = liveWeek();
    if (!lw) return "";
    const ended = Date.now() - new Date(lw.lock).getTime() > 5 * 86400000;   // well after the final round's kickoff
    return ended ? `<p class="muted">The contest is over. Thanks for playing! Final results are on <a href="standings.html">Standings</a>.</p>`
      : `<p><b>${esc(lw.round)}</b> games are underway and lineups are locked. Follow along on <a href="live.html">Live</a>.</p>`;
  }

  async function myteams() {
    const box = $("#mine"), signin = $("#signin");
    const jc = new URLSearchParams(location.search).get("join");
    if (jc) { store.set("joincode", jc.toUpperCase()); history.replaceState(null, "", location.pathname); }
    if (store.get("joincode") && !store.get("session")) $("#signin").insertAdjacentHTML("afterbegin", `<div class="alert info">You’ve been invited to a group. Sign in below and your teams join it automatically. Not registered yet? <a href="register.html">Register first</a>, then come back to this link.</div>`);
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
    const canRename = !DEMO && new Date() < new Date(C.weeks[0].lock);
    box.innerHTML = `
      <p class="small muted">Signed in as <b>${esc(j.email)}</b> · <a href="#" id="out">Sign out</a></p>
      ${wk ? `<p><b>${esc(wk.round)}</b> lineups lock <b>${fmtET(wk.lock)}</b> <span class="muted">(${countdownText(new Date(wk.lock))} left)</span></p>` : lockedNote()}
      ${j.teams.length ? j.teams.map((t) => `
        <div class="team-card">
          <h3 style="margin-top:8px">${esc(t.name)}</h3>
          ${canRename ? `<details class="rename small"><summary>Rename this team</summary>
            <form data-key="${esc(t.key)}" style="display:flex;gap:6px;flex-wrap:wrap;margin-top:6px">
              <input name="nn" maxlength="32" value="${esc(t.name)}" style="flex:1;min-width:160px" aria-label="New team name">
              <button class="btn btn-outline" type="submit">Save name</button></form><div class="rmsg"></div>
            <p class="muted" style="margin:4px 0 0">Names lock when the Wild Card round kicks off.</p></details>` : ""}
          ${teamSteps(t, wk)}
          ${!t.paid ? `<p class="small">Not paid yet? <a href="${esc(C.leagueSafeUrl || "register.html")}" target="_blank" rel="noopener">Pay on LeagueSafe</a> with this email. It usually shows here within a few minutes.</p>` : ""}
          <p>${t.ready && wk ? `<a class="btn btn-gold" href="lineup.html?f=${encodeURIComponent(t.fid)}">${t.saved ? "Edit lineup" : "Set lineup"}</a> ` : ""}
             ${t.fid ? `<a class="btn btn-outline" href="used.html?f=${encodeURIComponent(t.fid)}">Used players</a>` : ""}</p>
        </div>`).join("") : `<div class="alert info">No teams found for this email.</div>`}
      <p><a class="btn btn-teal" href="live.html">Live scoring</a></p>
      ${wk ? calendarHTML() : ""}`;
    box.querySelectorAll("details.rename form").forEach((f) => f.addEventListener("submit", async (e) => {
      e.preventDefault();
      const out = f.parentNode.querySelector(".rmsg"), nn = f.nn.value.trim(), b = f.querySelector("button");
      if (!nn) { out.innerHTML = `<div class="alert err">Type a team name.</div>`; return; }
      b.disabled = true; b.textContent = "Saving…";
      let r; try { r = await api("rename", { key: f.dataset.key, name: nn }); } catch (x) { r = { ok: false, error: "Couldn't reach the server. Try again." }; }
      b.disabled = false; b.textContent = "Save name";
      if (!r.ok) { out.innerHTML = `<div class="alert err">${esc(r.error)}</div>`; return; }
      f.closest(".team-card").querySelector("h3").textContent = r.name;
      out.innerHTML = `<div class="alert ok">Saved. Your team is now ${esc(r.name)}.</div>`;
    }));
    $("#out").addEventListener("click", async (e) => { e.preventDefault(); await api("logout"); store.set("session", null); store.set("myfids", null); store.set("mygroups", null); location.reload(); });
    if (j.teams.length && !DEMO) groupsPanel(box, j.teams);
  }

  /* ---------------- Group leaderboards ---------------- */
  // Private leaderboards (fantasy league, office, tailgate crew…). A team can be in any number of groups.
  const inviteLink = (code) => `${location.origin}/myteams.html?join=${code}`;
  async function groupsPanel(box, teams) {
    const el = document.createElement("div");
    el.className = "team-card groups";
    const anchor = [...box.children].find((c) => c.querySelector && c.querySelector('a[href="live.html"]'));
    box.insertBefore(el, anchor || null);
    const pending = store.get("joincode");
    let msg = "";
    if (pending) {
      store.set("joincode", null);
      const r = await api("groupJoin", { code: pending });
      msg = r.ok ? `<div class="alert ok">You joined <b>${esc(r.name)}</b> with all your teams. Untick any team you’d rather leave out.</div>` : `<div class="alert err">${esc(r.error)}</div>`;
    }
    const draw = (list, note = msg) => {
      store.set("mygroups", JSON.stringify(list.map((g) => ({ code: g.code, name: g.name }))));
      el.innerHTML = `<h3 style="margin-top:8px">Your groups</h3>
        <p class="small muted">Private leaderboards for your fantasy league, office or tailgate crew. A team can be in as many groups as you like.</p>
        ${note}
        ${list.length ? list.map((g) => `
          <div class="grp" data-code="${g.code}">
            <div class="grp-head"><b>${esc(g.name)}</b> <span class="pill">${g.teams} team${g.teams === 1 ? "" : "s"}</span> <span class="small muted">Code <b>${g.code}</b></span></div>
            <div class="grp-teams">${teams.map((t) => `<label class="check small"><input type="checkbox" value="${esc(t.key)}" ${g.keys.includes(t.key) ? "checked" : ""}> ${esc(t.name)}</label>`).join("")}</div>
            <p class="grp-links small"><a href="standings.html?g=${g.code}">Standings</a> · <a href="live.html?g=${g.code}">Live</a> · <a href="#" class="grp-invite">Copy invite link</a></p>
          </div>`).join("") : `<p class="small">You’re not in any groups yet.</p>`}
        <form class="grp-form" id="gJoin"><input id="gCode" placeholder="Group code" maxlength="8" autocomplete="off"><button class="btn btn-outline" type="submit">Join</button></form>
        <form class="grp-form" id="gNew"><input id="gName" placeholder="New group name, e.g. NPFFL" maxlength="40"><button class="btn btn-teal" type="submit">Start a group</button></form>`;
      el.querySelectorAll(".grp input[type=checkbox]").forEach((cb) => cb.addEventListener("change", async () => {
        const g = cb.closest(".grp"), keys = [...g.querySelectorAll("input:checked")].map((x) => x.value);
        if (!keys.length && !confirm("Take all your teams out of this group? You’ll leave it.")) { cb.checked = true; return; }
        const r = await api("groupSet", { code: g.dataset.code, keys });
        r.ok ? draw(r.groups, "") : alert(r.error);
      }));
      el.querySelectorAll(".grp-invite").forEach((a) => a.addEventListener("click", async (e) => {
        e.preventDefault();
        const g = a.closest(".grp"), name = g.querySelector("b").textContent, link = inviteLink(g.dataset.code);
        const text = `Join my group “${name}” in The Playoff Challenge: ${link}`;
        if (navigator.share) { navigator.share({ text }).catch(() => {}); return; }
        try { await navigator.clipboard.writeText(text); a.textContent = "Copied!"; } catch (x) { prompt("Copy this invite:", text); }
      }));
      $("#gJoin", el).addEventListener("submit", async (e) => {
        e.preventDefault(); const code = $("#gCode", el).value.trim(); if (!code) return;
        const r = await api("groupJoin", { code });
        r.ok ? draw(r.groups, `<div class="alert ok">You joined <b>${esc(r.name)}</b>.</div>`) : alert(r.error);
      });
      $("#gNew", el).addEventListener("submit", async (e) => {
        e.preventDefault(); const name = $("#gName", el).value.trim();
        const r = await api("groupCreate", { name });
        r.ok ? draw(r.groups, `<div class="alert ok">Group started. Share code <b>${r.code}</b> or use “Copy invite link”.</div>`) : alert(r.error);
      });
    };
    el.innerHTML = `<p class="muted small">Loading your groups…</p>`;
    const r = await api("groups");
    r.ok ? draw(r.groups) : (el.innerHTML = `<div class="alert err">${esc(r.error)}</div>`);
  }
  // Group chips for Standings and Live: "Everyone" + your groups (+ one from a shared ?g= link)
  async function getGroup(code) {
    const k = "grp_" + code;
    try { const c = JSON.parse(sessionStorage.getItem(k) || "null"); if (c && Date.now() - c.t < 120000) return c.d; } catch (e) {}
    const d = await getJSON(`${C.registerEndpoint}?action=group&code=${encodeURIComponent(code)}`);
    try { sessionStorage.setItem(k, JSON.stringify({ t: Date.now(), d })); } catch (e) {}
    return d;
  }
  async function groupBar(host, onPick) {
    if (DEMO) return;
    let mine = []; try { mine = JSON.parse(store.get("mygroups") || "[]"); } catch (e) {}
    const url = (new URLSearchParams(location.search).get("g") || "").toUpperCase();
    const list = [...mine];
    if (url && !list.some((g) => g.code === url)) { const g = await getGroup(url).catch(() => null); if (g && g.ok) list.push({ code: url, name: g.name }); }
    if (!list.length) return;
    const bar = document.createElement("div");
    bar.className = "chips grp-bar";
    bar.innerHTML = [{ code: "", name: "Everyone" }, ...list].map((g) => `<button type="button" class="chip" data-g="${g.code}">${esc(g.name)}</button>`).join("");
    host.parentElement.insertBefore(bar, host);
    const pick = async (code) => {
      bar.querySelectorAll("button").forEach((b) => b.classList.toggle("on", b.dataset.g === code));
      if (!code) { onPick(null, ""); history.replaceState(null, "", location.pathname); return; }
      const g = await getGroup(code).catch(() => null);
      if (!g || !g.ok) { onPick(null, ""); return; }
      history.replaceState(null, "", location.pathname + "?g=" + code);
      onPick(new Set(g.teams.map((t) => t.fid).filter(Boolean)), g.name);
    };
    bar.addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) pick(b.dataset.g); });
    pick(list.some((g) => g.code === url) ? url : "");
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
        : `<b>${cur.slot === "Def" ? "DEF" : cur.slot}:</b> <span class="muted">empty, pick below</span>`;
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
  // Rafter-style championship banners, drawn as SVG (original artwork, one colourway per season)
  const BANNER_THEMES = [
    { bg: "#0f5c55", bg2: "#0a3f3a", acc: "#f6c343", ink: "#ffffff" },   // tundra green / gold
    { bg: "#13283a", bg2: "#0b1720", acc: "#cfd8dc", ink: "#ffffff" },   // storm navy / silver
    { bg: "#7a0d12", bg2: "#4f070b", acc: "#f6c343", ink: "#ffffff" },   // crimson / gold
    { bg: "#3b2063", bg2: "#24123f", acc: "#f6c343", ink: "#ffffff" },   // royal purple / gold
    { bg: "#16181b", bg2: "#000000", acc: "#f6c343", ink: "#ffffff" },   // black / gold
    { bg: "#1d3f8f", bg2: "#122a63", acc: "#ffffff", ink: "#ffffff" },   // blue / white
    { bg: "#1d4a2c", bg2: "#11301c", acc: "#ffd766", ink: "#ffffff" },   // forest / pale gold
    { bg: "#8a4b12", bg2: "#5c300a", acc: "#fff1c9", ink: "#ffffff" },   // bronze / cream
  ];
  const champName = (c) => (Array.isArray(c.teams) && c.teams.length ? c.teams.join(" & ") : c.team);
  function nameLines(name) {
    const words = String(name).trim().split(/\s+/);
    if (words.length === 1 || name.length <= 11) return [name];
    let best = [name], bestW = Infinity;
    for (let i = 1; i < words.length; i++) {
      const a = words.slice(0, i).join(" "), b = words.slice(i).join(" "), w = Math.max(a.length, b.length);
      if (w < bestW) { bestW = w; best = [a, b]; }
    }
    return best;
  }
  function bannerSVG(c, i, all) {
    const t = BANNER_THEMES[(all.length - 1 - i) % BANNER_THEMES.length];   // oldest season keeps its colours as new ones are added
    const id = "bn" + esc(c.season) + "_" + i;
    // co-champions: "teams": ["A", "B"] — both names on one banner, one line each
    const co = Array.isArray(c.teams) && c.teams.length > 1;
    const lines = (co ? c.teams.slice(0, 3) : nameLines(c.team)).map((l) => String(l).toUpperCase());
    const longest = Math.max(...lines.map((l) => l.length));
    const fs = Math.max(13, Math.min(lines.length === 1 ? 28 : lines.length === 2 ? 24 : 18, 136 / (longest * 0.66)));
    const y0 = lines.length === 1 ? 238 : lines.length === 2 ? 232 : 226;
    const trophy = `<g transform="translate(100 96)" fill="${t.acc}">
        <path d="M-22 -30 H22 V-14 C22 6 12 18 0 20 C-12 18 -22 6 -22 -14 Z"/>
        <path d="M-22 -24 C-38 -24 -38 0 -18 4" fill="none" stroke="${t.acc}" stroke-width="5" stroke-linecap="round"/>
        <path d="M22 -24 C38 -24 38 0 18 4" fill="none" stroke="${t.acc}" stroke-width="5" stroke-linecap="round"/>
        <rect x="-4" y="19" width="8" height="10"/><rect x="-16" y="29" width="32" height="7" rx="2"/>
        <path d="M0 -22 l3 6.5 7 .8 -5.2 4.8 1.4 7 -6.2 -3.5 -6.2 3.5 1.4 -7 -5.2 -4.8 7 -.8z" fill="${t.bg}"/></g>`;
    return `<svg class="banner-svg" viewBox="0 0 200 340" role="img" aria-label="${esc(c.season)} champion banner: ${esc(champName(c))}">
      <defs><linearGradient id="${id}g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${t.bg}"/><stop offset="1" stop-color="${t.bg2}"/></linearGradient>
        <linearGradient id="${id}s" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#fff" stop-opacity="0"/><stop offset=".5" stop-color="#fff" stop-opacity=".10"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient></defs>
      <path d="M14 12 H186 V296 L100 334 L14 296 Z" fill="url(#${id}g)"/>
      <path d="M14 12 H186 V296 L100 334 L14 296 Z" fill="url(#${id}s)"/>
      <path d="M24 22 H176 V290 L100 323 L24 290 Z" fill="none" stroke="${t.acc}" stroke-width="2.5"/>
      <rect x="4" y="4" width="192" height="12" rx="6" fill="#c9a23a"/><rect x="4" y="4" width="192" height="5" rx="2.5" fill="#f3d27a"/>
      <text x="100" y="44" text-anchor="middle" fill="${t.acc}" font-family="'Saira Condensed',Impact,sans-serif" font-size="11" letter-spacing="2" font-weight="600" textLength="138" lengthAdjust="spacingAndGlyphs">THE PLAYOFF CHALLENGE</text>
      ${trophy}
      <text x="100" y="172" text-anchor="middle" fill="${t.ink}" font-family="'Saira Condensed',Impact,sans-serif" font-size="46" font-weight="700" letter-spacing="1">${esc(c.season)}</text>
      <text x="100" y="193" text-anchor="middle" fill="${t.acc}" font-family="'Saira Condensed',Impact,sans-serif" font-size="${co ? 12 : 14}" letter-spacing="${co ? 3 : 5}" font-weight="600">${co ? "CO-CHAMPIONS" : "CHAMPION"}</text>
      <line x1="56" y1="203" x2="144" y2="203" stroke="${t.acc}" stroke-width="1.5" opacity=".7"/>
      ${lines.map((l, k) => `<text x="100" y="${y0 + k * (fs + 4)}" text-anchor="middle" fill="${t.ink}" font-family="'Saira Condensed',Impact,sans-serif" font-size="${fs.toFixed(1)}" font-weight="700" letter-spacing=".5"${l.length * fs * 0.62 > 138 ? ' textLength="138" lengthAdjust="spacingAndGlyphs"' : ""}>${esc(l)}</text>`).join("")}
      <g fill="${t.acc}" transform="translate(100 282)">${[-18, 0, 18].map((x) => `<path transform="translate(${x} 0) scale(.9)" d="M0 -7 l2.1 4.6 5 .6 -3.7 3.4 1 5 -4.4 -2.5 -4.4 2.5 1 -5 -3.7 -3.4 5 -.6z"/>`).join("")}</g>
    </svg>`;
  }
  function nextBannerSVG(season) {
    return `<svg class="banner-svg" viewBox="0 0 200 340" role="img" aria-label="${season} champion banner, not yet won">
      <rect x="4" y="4" width="192" height="12" rx="6" fill="#c9a23a" opacity=".6"/>
      <path d="M14 12 H186 V296 L100 334 L14 296 Z" fill="rgba(255,255,255,.04)" stroke="#f6c343" stroke-width="2.5" stroke-dasharray="8 7"/>
      <text x="100" y="150" text-anchor="middle" fill="#f6c343" font-family="'Saira Condensed',Impact,sans-serif" font-size="46" font-weight="700">${season}</text>
      <text x="100" y="178" text-anchor="middle" fill="#cdd8de" font-family="'Saira Condensed',Impact,sans-serif" font-size="14" letter-spacing="4">CHAMPION</text>
      <text x="100" y="232" text-anchor="middle" fill="#ffffff" font-family="'Saira Condensed',Impact,sans-serif" font-size="28" font-weight="700" textLength="132" lengthAdjust="spacingAndGlyphs">YOUR TEAM?</text>
    </svg>`;
  }
  async function champions() {
    const box = $("#champs");
    const j = await getJSON("data/champions.json").catch(() => ({ seasons: [] }));
    const s = j.seasons || [];
    if (!s.length) { box.innerHTML = `<div class="alert info">The champions list is coming soon.</div>`; return; }
    const next = C.season > +s[0].season ? C.season : null;
    box.innerHTML = `
      <div class="rafters">
        ${next ? `<figure class="banner banner-next"><a href="register.html">${nextBannerSVG(next)}</a><figcaption>Enter for ${next}</figcaption></figure>` : ""}
        ${s.map((c, i) => `<figure class="banner">${bannerSVG(c, i, s)}<figcaption><b>${esc(champName(c))}</b>${c.owner ? ` · ${esc(c.owner)}` : ""}${c.points ? `<br>${esc(c.points)} pts` : ""}${c.entries ? ` · ${esc(c.entries)} teams${c.note ? ` (${esc(c.note.toLowerCase())})` : ""}` : ""}</figcaption></figure>`).join("")}
      </div>
      <p class="small muted center" style="margin-top:14px">${s.length} champions since ${esc(s[s.length - 1].season)}. The contest took a few seasons off between 2020 and 2025.</p>`;
  }
  // Subscribed calendar of lock times: updates itself when the NFL sets kickoff times
  function calendarHTML() {
    const host = location.host || "theplayoffchallenge.com", feed = `${host}/api/calendar.ics`;
    return `<div class="cal"><b>Add the lock times to your calendar</b>
      <span class="small muted">Updates by itself when the NFL sets the playoff kickoff times, with alerts 3 hours and 30 minutes before each lock.</span>
      <span class="cal-links"><a class="btn btn-outline" href="webcal://${feed}">iPhone / Mac</a>
      <a class="btn btn-outline" href="https://calendar.google.com/calendar/render?cid=${encodeURIComponent("webcal://" + feed)}" target="_blank" rel="noopener">Google</a>
      <a class="btn btn-outline" href="https://outlook.live.com/calendar/0/addfromweb?url=${encodeURIComponent("https://" + feed)}&name=${encodeURIComponent("Playoff Challenge lineup locks")}" target="_blank" rel="noopener">Outlook</a></span></div>`;
  }
  function rules() {
    const f = (d) => new Date(d).toLocaleString("en-US", { timeZone: "America/New_York", weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) + " ET";
    const l = $("#locks"); if (l) { l.innerHTML = C.weeks.map((w) => `<tr><td>${esc(w.round)}</td><td>${f(w.lock)}</td></tr>`).join(""); l.closest("table").insertAdjacentHTML("afterend", calendarHTML()); }
    payoutWidget($("#payouts"), lastYearN());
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
    let open = null, data = null, only = null;
    groupBar(box, (set) => { only = set; draw(); });
    const left = (s) => (s <= 0 ? "Final" : s >= 3600 ? "Not started" : Math.ceil(s / 60) + " min left");
    function draw() {
      if (!data || !data.teams) return;
      const q = ($("#lq").value || "").toLowerCase();
      const rows = data.teams.filter((t) => !only || only.has(t.fid)).map((t) => ({ ...t, total: (prior[t.fid] || 0) + t.score }))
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
    chrome();                                   // header, menu and footer draw instantly
    try { const sp = new URLSearchParams(location.search).get("src"); if (sp) localStorage.setItem("tpc_src", sp.slice(0, 30)); } catch (e) {}
    document.querySelectorAll("[data-leaguesafe]").forEach((a) => (a.href = C.leagueSafeUrl));
    document.querySelectorAll("[data-fee]").forEach((e) => (e.textContent = money(C.entryFee)));
    const page = document.body.dataset.page;
    // only pages that show lock times or the open week wait for the backend's dates
    const DATED = new Set(["myteams.html", "lineup.html", "live.html", "rules.html"]);
    if (DATED.has(page)) await Promise.race([loadDates(), new Promise((r) => setTimeout(r, 2500))]);
    else loadDates();
    // While the backend runs a regular-season test week, tell players it's a practice league.
    if (["myteams.html", "lineup.html", "live.html"].includes(page) && C.weeks.some((w) => /^test/i.test(w.round || ""))) {
      const b = document.createElement("div");
      b.className = "alert info test-banner";
      b.innerHTML = `<b>Practice round.</b> Your team is in a test league using regular-season games. Feel free to try setting a lineup. It doesn't count. The test league is deleted when MyFantasyLeague opens playoff leagues after Week 16, and your paid team moves to the real contest automatically.`;
      $("main").prepend(b);
    }
    ({ "index.html": home, "register.html": register, "standings.html": standings, "used.html": used, "myteams.html": myteams, "free.html": free, "lineup.html": lineup, "live.html": live, "rules.html": rules, "champions.html": champions }[page] || (() => {}))();
  });
  window.TPCUtil = { baseEmail, sha256, weeklyPrize };
})();
