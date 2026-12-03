/* global TH, browser */
"use strict";
const $ = (id) => document.getElementById(id);
const DAY_LETTERS = ["S", "M", "T", "W", "T", "F", "S"];
let settings;
let blocks = {};
// Schedules and "Always block" modes as they were before this settings session.
// These are what's actually enforced (and what strict mode locks) until the session ends.
let committed = { schedules: [], modes: {} };

// Keeps the session alive; closing this tab tells the background to apply pending changes.
browser.runtime.connect({ name: "settings-session" });

async function loadSettings() {
  const data = await browser.storage.local.get("settings");
  settings = data.settings || structuredClone(TH.DEFAULT_SETTINGS);
  settings.defaults = { ...TH.DEFAULT_SETTINGS.defaults, ...settings.defaults };
  settings.sites = settings.sites || {};
  settings.schedules = settings.schedules || [];
  if (settings.strict === undefined) settings.strict = true;
}

async function loadBlocks() {
  const res = await browser.runtime.sendMessage({ type: "blockInfo" });
  blocks = (res && res.blocks) || {};
  const c = await browser.runtime.sendMessage({ type: "committedState" });
  if (c) committed = { schedules: c.schedules || [], modes: c.modes || {} };
}

function committedSettings() {
  const sites = {};
  for (const [k, s] of Object.entries(settings.sites)) {
    sites[k] = { ...s, mode: committed.modes[k] === "block" ? "block" : "pause" };
  }
  return { ...settings, sites, schedules: committed.schedules };
}

function committedSchedule(sch) {
  return committed.schedules.find((c) => c.id === sch.id) || null;
}

let flashTimer;
async function save() {
  await browser.storage.local.set({ settings });
  const el = $("saved");
  el.classList.add("show");
  clearTimeout(flashTimer);
  flashTimer = setTimeout(() => el.classList.remove("show"), 1200);
}

// A timed block or schedule (not "always block") is currently holding this site.
function siteLocked(key) {
  if (!settings.strict) return null;
  const r = TH.blockReasonAt(key, new Date(), committedSettings(), blocks);
  return r && r.type !== "always" ? r : null;
}

function scheduleLocked(sch) {
  const c = committedSchedule(sch);
  return settings.strict && !!c && TH.scheduleBlocking(c, new Date());
}

function anythingLocked() {
  const now = Date.now();
  if (Object.values(blocks).some((u) => u > now)) return true;
  return committed.schedules.some((s) => TH.scheduleBlocking(s, new Date()));
}

// ---------- sites ----------

function renderSites() {
  const tbody = $("sites");
  tbody.innerHTML = "";
  const keys = Object.keys(settings.sites).sort();
  for (const key of keys) {
    const s = settings.sites[key];
    const lock = siteLocked(key);
    const tr = document.createElement("tr");
    if (s.enabled === false) tr.className = "off";

    const on = document.createElement("input");
    on.type = "checkbox";
    on.checked = s.enabled !== false;
    on.disabled = !!lock;
    on.addEventListener("change", () => {
      s.enabled = on.checked;
      tr.className = on.checked ? "" : "off";
      save();
    });

    const name = document.createElement("td");
    name.className = "site";
    name.textContent = key;
    if (lock) {
      const tag = document.createElement("span");
      tag.className = "blocked-tag";
      tag.textContent = `· ${lock.label}`;
      name.appendChild(tag);
    } else if (s.mode === "block" && committed.modes[key] !== "block" && s.enabled !== false) {
      const tag = document.createElement("span");
      tag.className = "pending-tag";
      tag.textContent = "· blocks when settings lock";
      name.appendChild(tag);
    }

    const modeTd = document.createElement("td");
    const mode = document.createElement("select");
    mode.innerHTML = `<option value="pause">Pause</option><option value="block">Always block</option>`;
    mode.value = s.mode === "block" ? "block" : "pause";
    mode.disabled = !!lock;
    mode.addEventListener("change", () => {
      if (mode.value === "block") s.mode = "block";
      else delete s.mode;
      save();
    });
    modeTd.appendChild(mode);

    const numCell = (field, placeholder) => {
      const td = document.createElement("td");
      const inp = document.createElement("input");
      inp.type = "number";
      inp.min = "0";
      inp.placeholder = placeholder;
      inp.value = s[field] ?? "";
      inp.disabled = !!lock;
      if (lock) inp.title = "Locked while blocked (strict mode)";
      inp.addEventListener("change", () => {
        if (inp.value === "") delete s[field];
        else s[field] = Math.max(0, Number(inp.value));
        save();
      });
      td.appendChild(inp);
      return td;
    };

    const d = settings.defaults;
    const del = document.createElement("button");
    del.className = "ghost danger";
    del.textContent = "Remove";
    del.disabled = !!lock;
    del.title = lock ? "Locked while blocked (strict mode)" : "";
    del.addEventListener("click", () => {
      delete settings.sites[key];
      for (const sch of settings.schedules) {
        if (sch.sites) sch.sites = sch.sites.filter((k) => k !== key);
      }
      save();
      renderAll();
    });

    const tdOn = document.createElement("td");
    tdOn.appendChild(on);
    const tdDel = document.createElement("td");
    tdDel.appendChild(del);

    tr.append(
      tdOn,
      name,
      modeTd,
      numCell("delaySec", String(d.delaySec)),
      numCell("maxOpens", d.maxOpens ? String(d.maxOpens) : "∞"),
      numCell("maxMinutes", d.maxMinutes ? String(d.maxMinutes) : "∞"),
      tdDel
    );
    tbody.appendChild(tr);
  }
  if (!keys.length) {
    const tr = document.createElement("tr");
    tr.innerHTML = `<td colspan="7" class="muted">No sites yet. Add one above.</td>`;
    tbody.appendChild(tr);
  }
}

$("addForm").addEventListener("submit", (e) => {
  e.preventDefault();
  const domain = TH.normalizeDomain($("addInput").value);
  if (!domain || !domain.includes(".")) return;
  settings.sites[domain] = settings.sites[domain] || { enabled: true };
  $("addInput").value = "";
  save();
  renderAll();
});

// ---------- schedules ----------

function renderSchedules() {
  const wrap = $("schedules");
  wrap.innerHTML = "";
  if (!settings.schedules.length) {
    wrap.innerHTML = `<p class="muted" style="margin:0">No schedules yet.</p>`;
    return;
  }
  const siteKeys = Object.keys(settings.sites).sort();

  settings.schedules.forEach((sch, idx) => {
    const locked = scheduleLocked(sch);
    const c = committedSchedule(sch);
    const blocking = !!c && TH.scheduleBlocking(c, new Date());
    const willBlock = TH.scheduleBlocking(sch, new Date());
    const card = document.createElement("div");
    card.className = "sched" + (locked ? " locked" : "");

    // top row: enabled, name, status, delete
    const top = document.createElement("div");
    top.className = "sched-top";
    const en = document.createElement("input");
    en.type = "checkbox";
    en.checked = sch.enabled !== false;
    en.title = "On / off";
    en.addEventListener("change", () => { sch.enabled = en.checked; save(); renderAll(); });
    const name = document.createElement("input");
    name.className = "name";
    name.value = sch.name;
    name.addEventListener("change", () => { sch.name = name.value.trim() || "Schedule"; save(); });
    const badge = document.createElement("span");
    if (blocking) {
      badge.className = "badge active";
      badge.textContent = "Blocking now";
    } else if (willBlock) {
      badge.className = "badge pending";
      badge.textContent = "Blocks when settings lock";
      badge.title = "Takes effect when settings relock, you press Lock now, or you close this tab";
    } else {
      badge.className = "badge idle";
      badge.textContent = sch.enabled === false ? "Off" : "Not blocking";
    }
    const del = document.createElement("button");
    del.className = "ghost danger";
    del.textContent = "Delete";
    del.addEventListener("click", () => {
      settings.schedules.splice(idx, 1);
      save();
      renderAll();
    });
    top.append(en, name, badge, del);

    // when
    const when = document.createElement("div");
    when.className = "sched-row";
    const type = document.createElement("select");
    type.innerHTML = `<option value="block">Block during</option><option value="allow">Only allow during</option>`;
    type.value = sch.type === "allow" ? "allow" : "block";
    type.addEventListener("change", () => { sch.type = type.value; save(); renderAll(); });
    const start = document.createElement("input");
    start.type = "time";
    start.value = sch.start;
    start.addEventListener("change", () => { sch.start = start.value || "00:00"; save(); renderAll(); });
    const dash = document.createElement("span");
    dash.textContent = "to";
    const end = document.createElement("input");
    end.type = "time";
    end.value = sch.end;
    end.addEventListener("change", () => { sch.end = end.value || "00:00"; save(); renderAll(); });
    const overnight = document.createElement("span");
    overnight.className = "muted";
    const sm = TH.hm(sch.start), em = TH.hm(sch.end);
    overnight.textContent = sm === em ? "(all day)" : em < sm ? "(through midnight)" : "";
    when.append(type, start, dash, end, overnight);

    // days
    const daysRow = document.createElement("div");
    daysRow.className = "sched-row";
    const days = document.createElement("div");
    days.className = "days";
    DAY_LETTERS.forEach((letter, d) => {
      const b = document.createElement("button");
      b.textContent = letter;
      b.title = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"][d];
      if ((sch.days || []).includes(d)) b.classList.add("on");
      b.addEventListener("click", () => {
        const set = new Set(sch.days || []);
        set.has(d) ? set.delete(d) : set.add(d);
        sch.days = [...set].sort();
        save();
        renderAll();
      });
      if (locked) b.disabled = true;
      days.appendChild(b);
    });
    const presets = document.createElement("span");
    presets.className = "muted";
    presets.style.fontSize = "13px";
    for (const [label, list] of [["Weekdays", [1, 2, 3, 4, 5]], ["Every day", [0, 1, 2, 3, 4, 5, 6]]]) {
      const a = document.createElement("button");
      a.className = "ghost";
      a.style.padding = "4px 10px";
      a.style.fontSize = "12px";
      a.textContent = label;
      a.disabled = locked;
      a.addEventListener("click", () => { sch.days = list; save(); renderAll(); });
      presets.appendChild(a);
    }
    daysRow.append(days, presets);

    // sites
    const sitesRow = document.createElement("div");
    sitesRow.className = "sitepick";
    const allLbl = document.createElement("label");
    const all = document.createElement("input");
    all.type = "checkbox";
    all.checked = !sch.sites || sch.sites.length === 0;
    allLbl.append(all, document.createTextNode(" All gated sites"));
    sitesRow.appendChild(allLbl);
    all.addEventListener("change", () => {
      sch.sites = all.checked ? [] : siteKeys.slice(0, 1);
      save();
      renderAll();
    });
    all.disabled = locked;
    if (!all.checked) {
      for (const key of siteKeys) {
        const l = document.createElement("label");
        const c = document.createElement("input");
        c.type = "checkbox";
        c.checked = sch.sites.includes(key);
        c.disabled = locked;
        c.addEventListener("change", () => {
          const set = new Set(sch.sites);
          c.checked ? set.add(key) : set.delete(key);
          sch.sites = [...set];
          if (!sch.sites.length) sch.sites = [];
          save();
          renderAll();
        });
        l.append(c, document.createTextNode(" " + key));
        sitesRow.appendChild(l);
      }
    }

    card.append(top, when, daysRow, sitesRow);
    if (locked) {
      for (const el of [en, name, del, type, start, end]) el.disabled = true;
      const note = document.createElement("p");
      note.className = "lock-note";
      note.textContent = "Locked while it's blocking (strict mode). You can edit it again once the block window ends.";
      card.appendChild(note);
    }
    wrap.appendChild(card);
  });
}

$("addSchedule").addEventListener("click", () => {
  settings.schedules.push({
    id: Math.random().toString(36).slice(2, 10),
    name: "Work hours",
    enabled: false,
    type: "block",
    days: [1, 2, 3, 4, 5],
    start: "09:00",
    end: "17:00",
    sites: []
  });
  save();
  renderAll();
});

// ---------- timed locks ----------

function renderLocks() {
  const sel = $("lockTarget");
  const current = sel.value;
  if (document.activeElement !== sel) sel.innerHTML = `<option value="*">All gated sites</option>`;
  for (const key of Object.keys(settings.sites).sort()) {
    if (document.activeElement === sel) break;
    if (settings.sites[key].enabled === false) continue;
    const o = document.createElement("option");
    o.value = key;
    o.textContent = key;
    sel.appendChild(o);
  }
  if ([...sel.options].some((o) => o.value === current)) sel.value = current;

  const ul = $("locks");
  ul.innerHTML = "";
  for (const [k, until] of Object.entries(blocks).sort((a, b) => b[1] - a[1])) {
    if (until <= Date.now()) continue;
    const li = document.createElement("li");
    const n = document.createElement("span");
    n.textContent = k === "*" ? "All gated sites" : k;
    const t = document.createElement("span");
    t.className = "live";
    t.textContent = `${TH.fmtLong((until - Date.now()) / 1000)} left · until ${TH.fmtWhen(until)}`;
    li.append(n, t);
    ul.appendChild(li);
  }
}

$("lockGo").addEventListener("click", async () => {
  const btn = $("lockGo");
  const minutes = Math.round(Number($("lockMinutes").value));
  if (!(minutes > 0)) return;
  if (btn.dataset.armed !== "1") {
    btn.dataset.armed = "1";
    btn.textContent = `Lock until ${TH.fmtWhen(Date.now() + minutes * 60000)}? Click again`;
    setTimeout(() => { btn.dataset.armed = ""; btn.textContent = "Block"; }, 4000);
    return;
  }
  btn.dataset.armed = "";
  btn.textContent = "Block";
  await browser.runtime.sendMessage({ type: "startBlock", target: $("lockTarget").value, minutes });
  await loadBlocks();
  renderAll();
});

// ---------- defaults ----------

const NUM_FIELDS = ["delaySec", "progressiveStep", "maxDelaySec", "maxOpens", "maxMinutes"];

function renderDefaults() {
  const d = settings.defaults;
  for (const f of NUM_FIELDS) $(f).value = d[f];
  $("durations").value = (d.durations || []).join(", ");
  $("overridePhrase").value = settings.overridePhrase;
  $("showTimer").checked = settings.showTimer !== false;
  $("strict").checked = settings.strict !== false;
  $("settingsDelaySec").value = settings.settingsDelaySec ?? 30;
  $("settingsUnlockMin").value = settings.settingsUnlockMin ?? 5;
  const lockStrict = settings.strict !== false && anythingLocked();
  $("strict").disabled = lockStrict;
  $("strict").parentElement.title = lockStrict ? "Can't turn off strict mode while a block is active" : "";
}

for (const f of NUM_FIELDS) {
  $(f).addEventListener("change", () => {
    settings.defaults[f] = Math.max(0, Number($(f).value) || 0);
    save();
    renderSites(); // placeholders show defaults
  });
}
$("durations").addEventListener("change", () => {
  const list = $("durations").value
    .split(/[,\s]+/)
    .map(Number)
    .filter((n) => Number.isFinite(n) && n > 0 && n <= 180);
  settings.defaults.durations = [...new Set(list)].sort((a, b) => a - b);
  if (!settings.defaults.durations.length) settings.defaults.durations = [5];
  $("durations").value = settings.defaults.durations.join(", ");
  save();
});
$("overridePhrase").addEventListener("change", () => {
  const v = $("overridePhrase").value.trim();
  settings.overridePhrase = v || TH.DEFAULT_SETTINGS.overridePhrase;
  save();
});
$("showTimer").addEventListener("change", () => {
  settings.showTimer = $("showTimer").checked;
  save();
});
$("settingsDelaySec").addEventListener("change", () => {
  settings.settingsDelaySec = Math.max(0, Math.min(600, Number($("settingsDelaySec").value) || 0));
  save();
});
$("settingsUnlockMin").addEventListener("change", () => {
  settings.settingsUnlockMin = Math.max(1, Math.min(60, Number($("settingsUnlockMin").value) || 5));
  save();
});

$("strict").addEventListener("change", () => {
  settings.strict = $("strict").checked;
  save();
  renderAll();
});

// ---------- stats ----------

async function renderStats() {
  const { stats } = await browser.runtime.sendMessage({ type: "allStats" });
  const days = [];
  for (let i = 6; i >= 0; i--) {
    const d = new Date();
    d.setDate(d.getDate() - i);
    days.push({ key: TH.todayKey(d), date: d });
  }

  const totals = {};
  const perDay = days.map(({ key, date }) => {
    const day = stats[key] || {};
    let secs = 0;
    for (const [site, s] of Object.entries(day)) {
      secs += s.seconds;
      const t = (totals[site] = totals[site] || TH.emptyDay());
      t.attempts += s.attempts;
      t.opens += s.opens;
      t.turnedBack += s.turnedBack;
      t.seconds += s.seconds;
    }
    return { date, secs };
  });

  const max = Math.max(60, ...perDay.map((d) => d.secs));
  const chart = $("chart");
  chart.innerHTML = "";
  for (const { date, secs } of perDay) {
    const bar = document.createElement("div");
    bar.className = "bar";
    const val = document.createElement("span");
    val.className = "val";
    val.textContent = secs ? TH.fmtDuration(secs) : "";
    const fill = document.createElement("div");
    fill.className = "fill";
    fill.style.height = `${(secs / max) * 85}%`;
    const lbl = document.createElement("span");
    lbl.className = "lbl";
    lbl.textContent = date.toLocaleDateString(undefined, { weekday: "short" });
    bar.append(val, fill, lbl);
    chart.appendChild(bar);
  }

  const body = $("statsBody");
  body.innerHTML = "";
  const rows = Object.entries(totals).sort((a, b) => b[1].seconds - a[1].seconds);
  for (const [site, t] of rows) {
    const tr = document.createElement("tr");
    for (const v of [site, t.attempts, t.opens, t.turnedBack, TH.fmtDuration(t.seconds)]) {
      const td = document.createElement("td");
      td.textContent = v;
      tr.appendChild(td);
    }
    body.appendChild(tr);
  }
  if (!rows.length) {
    body.innerHTML = `<tr><td colspan="5" class="muted">No activity in the last week.</td></tr>`;
  }
}

$("reset").addEventListener("click", async () => {
  const btn = $("reset");
  if (btn.dataset.armed !== "1") {
    btn.dataset.armed = "1";
    btn.textContent = "Click again to confirm";
    setTimeout(() => { btn.dataset.armed = ""; btn.textContent = "Reset stats"; }, 3000);
    return;
  }
  await browser.runtime.sendMessage({ type: "resetStats" });
  btn.dataset.armed = "";
  btn.textContent = "Reset stats";
  renderStats();
});

function renderAll() {
  renderSites();
  renderSchedules();
  renderLocks();
  renderDefaults();
}

// ---------- settings lock ----------
// The page is inert behind an overlay until a countdown (visible + focused time only) finishes.

let unlockedUntil = 0;
let countdownRunning = false;

function setLocked(locked) {
  $("gate").classList.toggle("hidden", !locked);
  $("unlockBar").classList.toggle("hidden", locked);
  $("main").inert = locked;
}

function runGate(relocked) {
  setLocked(true);
  if (countdownRunning) return;
  countdownRunning = true;
  $("gateTitle").textContent = relocked ? "Settings locked again." : "Settings are locked.";
  $("gateUnlock").classList.add("hidden");
  const orb = $("gateOrb");
  orb.classList.remove("done");
  browser.runtime.sendMessage({ type: "settingsLock" }).then(({ delaySec }) => {
    let remaining = delaySec * 1000;
    let last = performance.now();
    const frame = (now) => {
      const dt = now - last;
      last = now;
      if (!document.hidden && document.hasFocus()) remaining -= dt;
      $("gateCount").textContent = Math.max(0, Math.ceil(remaining / 1000));
      if (remaining > 0) return requestAnimationFrame(frame);
      orb.classList.add("done");
      $("gateCount").textContent = "✓";
      $("gateUnlock").classList.remove("hidden");
      $("gateUnlock").focus();
      countdownRunning = false;
    };
    requestAnimationFrame(frame);
  });
}

$("gateUnlock").addEventListener("click", async () => {
  const res = await browser.runtime.sendMessage({ type: "unlockSettings" });
  unlockedUntil = res.unlockedUntil;
  setLocked(false);
  checkLock();
  await loadSettings();
  await loadBlocks();
  renderAll();
});
$("gateLeave").addEventListener("click", () => window.close());
$("relock").addEventListener("click", async () => {
  await browser.runtime.sendMessage({ type: "lockSettings" });
  unlockedUntil = 0;
  runGate(false);
});

function checkLock() {
  if (unlockedUntil > Date.now()) {
    $("unlockLeft").textContent = TH.fmtClock((unlockedUntil - Date.now()) / 1000);
  } else if ($("gate").classList.contains("hidden")) {
    unlockedUntil = 0;
    // Apply pending schedule changes right away rather than on the next background tick.
    browser.runtime.sendMessage({ type: "lockSettings" });
    runGate(true);
  }
}

(async () => {
  const lock = await browser.runtime.sendMessage({ type: "settingsLock" });
  unlockedUntil = lock.unlockedUntil;
  if (unlockedUntil > Date.now()) { setLocked(false); checkLock(); }
  else runGate(false);
  setInterval(checkLock, 1000);

  await loadSettings();
  await loadBlocks();
  renderAll();
  renderStats();

  // Keep lock states and countdowns fresh, but never while you're typing in a field.
  let n = 0;
  setInterval(async () => {
    await loadBlocks();
    renderLocks();
    if (++n % 15) return;
    const el = document.activeElement;
    if (el && /^(INPUT|SELECT|TEXTAREA)$/.test(el.tagName)) return;
    renderAll();
  }, 1000);
})();
