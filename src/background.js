/* global TH, browser */
"use strict";

const PAUSE_PAGE = browser.runtime.getURL("pages/pause.html");
const TICK_MS = 5000;
const IDLE_SECONDS = 60;
const STATS_KEEP_DAYS = 60;

let settings = structuredClone(TH.DEFAULT_SETTINGS);
let stats = {};       // { "YYYY-MM-DD": { site: {attempts, opens, turnedBack, seconds} } }
let allowances = {};  // { site: { expiresAt, grantedAt, minutes } }
let blocks = {};      // { "*" | site: untilMs }  hard "Block for…" locks, can't be cancelled
let ready = false;
let settingsUnlockedUntil = 0;
let settingsPorts = 0;

// ---------- committed blocking rules ----------
// Schedules and "Always block" only take effect when a settings session ends
// (it relocks, "Lock now", or the settings tab closes). Until then the rules
// from before the session keep running, so turning a schedule on doesn't
// lock you out of the page you're still editing it in.
let committed = { schedules: [], modes: {} };

function commit() {
  committed = {
    schedules: structuredClone(settings.schedules || []),
    modes: Object.fromEntries(
      Object.entries(settings.sites || {}).map(([k, s]) => [k, s.mode === "block" ? "block" : "pause"])
    )
  };
}

function sessionOpen() {
  return settingsUnlockedUntil > Date.now();
}

function endSession() {
  settingsUnlockedUntil = 0;
  commit();
}

// Settings with the committed schedules and modes swapped in.
function effectiveSettings() {
  const sites = {};
  for (const [k, s] of Object.entries(settings.sites || {})) {
    sites[k] = { ...s, mode: committed.modes[k] === "block" ? "block" : "pause" };
  }
  return { ...settings, sites, schedules: committed.schedules };
}

// ---------- persistence ----------

async function load() {
  const data = await browser.storage.local.get(["settings", "stats", "allowances", "blocks"]);
  if (data.settings) {
    settings = {
      ...structuredClone(TH.DEFAULT_SETTINGS),
      ...data.settings,
      defaults: { ...TH.DEFAULT_SETTINGS.defaults, ...(data.settings.defaults || {}) },
      sites: data.settings.sites || {},
      schedules: data.settings.schedules || []
    };
  } else {
    await browser.storage.local.set({ settings });
  }
  stats = data.stats || {};
  allowances = data.allowances || {};
  blocks = data.blocks || {};
  pruneStats();
  commit();
  ready = true;
}

let saveTimer = null;
function saveSoon() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    browser.storage.local.set({ stats, allowances, blocks });
  }, 500);
}

function pruneStats() {
  const cutoff = Date.now() - STATS_KEEP_DAYS * 86400000;
  for (const day of Object.keys(stats)) {
    if (new Date(day + "T00:00:00").getTime() < cutoff) delete stats[day];
  }
}

browser.storage.onChanged.addListener((changes, area) => {
  if (area !== "local") return;
  if (changes.settings && changes.settings.newValue) {
    settings = { ...changes.settings.newValue, schedules: changes.settings.newValue.schedules || [] };
    // A site removed or disabled shouldn't keep an allowance hanging around.
    for (const key of Object.keys(allowances)) {
      if (!settings.sites[key] || settings.sites[key].enabled === false) delete allowances[key];
    }
    if (!sessionOpen()) commit();
  }
});

// The settings page holds a port open; closing the last settings tab ends the session.
browser.runtime.onConnect.addListener((port) => {
  if (port.name !== "settings-session") return;
  settingsPorts += 1;
  port.onDisconnect.addListener(() => {
    settingsPorts = Math.max(0, settingsPorts - 1);
    if (settingsPorts === 0 && settingsUnlockedUntil) endSession();
  });
});

function dayStats(key) {
  const day = TH.todayKey();
  if (!stats[day]) stats[day] = {};
  if (!stats[day][key]) stats[day][key] = TH.emptyDay();
  return stats[day][key];
}

// ---------- gating logic ----------

function siteFor(url) {
  try {
    const u = new URL(url);
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    const key = TH.matchSite(u.hostname, settings.sites);
    if (!key) return null;
    if (!TH.resolveSiteConfig(settings, key).enabled) return null;
    return key;
  } catch (e) {
    return null;
  }
}

function hasAllowance(key) {
  const a = allowances[key];
  return !!(a && a.expiresAt > Date.now());
}

function blockNow(key) {
  return TH.blockReasonAt(key, new Date(), effectiveSettings(), blocks);
}

function limitState(key) {
  const cfg = TH.resolveSiteConfig(settings, key);
  const st = dayStats(key);
  if (cfg.maxOpens > 0 && st.opens >= cfg.maxOpens) return "opens";
  if (cfg.maxMinutes > 0 && st.seconds >= cfg.maxMinutes * 60) return "minutes";
  return null;
}

function pauseUrl(target, reason) {
  return `${PAUSE_PAGE}?u=${encodeURIComponent(target)}&r=${reason}`;
}

browser.webRequest.onBeforeRequest.addListener(
  (details) => {
    if (!ready) return {};
    if (details.tabId < 0) return {};
    const key = siteFor(details.url);
    if (!key) return {};
    if (blockNow(key)) return { redirectUrl: pauseUrl(details.url, "blocked") };
    if (hasAllowance(key)) return {};
    return { redirectUrl: pauseUrl(details.url, "gate") };
  },
  { urls: ["http://*/*", "https://*/*"], types: ["main_frame"] },
  ["blocking"]
);

async function sendTabsToPause(key, reason) {
  const tabs = await browser.tabs.query({});
  for (const tab of tabs) {
    if (tab.url && siteFor(tab.url) === key) {
      browser.tabs.update(tab.id, { url: pauseUrl(tab.url, reason) }).catch(() => {});
    }
  }
}

function endAllowance(key, reason) {
  if (!allowances[key]) return;
  delete allowances[key];
  saveSoon();
  sendTabsToPause(key, reason);
}

// ---------- usage tracking ----------

async function tick() {
  if (!ready) return;
  const now = Date.now();
  if (settingsUnlockedUntil && !sessionOpen()) endSession();

  for (const [key, a] of Object.entries(allowances)) {
    if (blockNow(key)) endAllowance(key, "blocked");
    else if (a.expiresAt <= now) endAllowance(key, "expired");
  }
  for (const [k, until] of Object.entries(blocks)) {
    if (until <= now) {
      delete blocks[k];
      saveSoon();
    }
  }

  try {
    const state = await browser.idle.queryState(IDLE_SECONDS);
    if (state !== "active") return;
    const win = await browser.windows.getLastFocused({ populate: false });
    if (!win || !win.focused) return;
    const [tab] = await browser.tabs.query({ active: true, windowId: win.id });
    if (!tab || !tab.url) return;
    const key = siteFor(tab.url);
    if (!key || !hasAllowance(key)) return;

    const st = dayStats(key);
    st.seconds += TICK_MS / 1000;
    saveSoon();

    if (limitState(key) === "minutes") endAllowance(key, "limit");
  } catch (e) {
    // windows can vanish mid-query; ignore
  }
}
setInterval(tick, TICK_MS);

// ---------- messaging ----------

function durationsFor(key) {
  const cfg = TH.resolveSiteConfig(settings, key);
  const list = (settings.defaults.durations || [1, 5, 15]).map(Number).filter((n) => n > 0);
  if (cfg.maxMinutes > 0) {
    const remaining = Math.max(0, cfg.maxMinutes - dayStats(key).seconds / 60);
    const fit = list.filter((n) => n <= remaining);
    if (fit.length) return fit;
    return remaining >= 0.5 ? [Math.max(1, Math.floor(remaining))] : [];
  }
  return list;
}

function delayFor(key) {
  const cfg = TH.resolveSiteConfig(settings, key);
  const d = settings.defaults;
  const extra = (Number(d.progressiveStep) || 0) * dayStats(key).opens;
  return Math.min(Math.max(cfg.delaySec + extra, 0), Math.max(Number(d.maxDelaySec) || 60, cfg.delaySec));
}

const handlers = {
  async gateInfo({ url, countAttempt }) {
    const key = siteFor(url);
    if (!key) return { key: null };
    const st = dayStats(key);
    if (countAttempt) {
      st.attempts += 1;
      saveSoon();
    }
    const cfg = TH.resolveSiteConfig(settings, key);
    const reason = blockNow(key);
    return {
      key,
      block: reason ? { ...reason, until: TH.blockedUntil(key, effectiveSettings(), blocks) } : null,
      cfg,
      today: { ...st },
      delaySec: delayFor(key),
      limit: limitState(key),
      durations: durationsFor(key),
      overridePhrase: settings.overridePhrase,
      allowed: hasAllowance(key)
    };
  },

  async grant({ key, minutes, override }) {
    if (!settings.sites[key]) return { ok: false, error: "unknown site" };
    if (blockNow(key)) return { ok: false, error: "blocked" };
    const limit = limitState(key);
    if (limit && !override) return { ok: false, error: "limit" };
    minutes = Math.max(1, Math.min(Number(minutes) || 1, 180));
    const now = Date.now();
    allowances[key] = { grantedAt: now, expiresAt: now + minutes * 60000, minutes };
    dayStats(key).opens += 1;
    saveSoon();
    return { ok: true };
  },

  async turnBack({ key }, sender) {
    if (key) {
      dayStats(key).turnedBack += 1;
      saveSoon();
    }
    return { ok: true };
  },

  // Close the tab, unless it's the last one in its window (closing that would
  // close the window), in which case blank it out instead.
  async leaveTab(_msg, sender) {
    if (!sender.tab) return { ok: false };
    const siblings = await browser.tabs.query({ windowId: sender.tab.windowId });
    if (siblings.length > 1) await browser.tabs.remove(sender.tab.id);
    else await browser.tabs.update(sender.tab.id, { url: "about:blank" });
    return { ok: true };
  },

  // Content-script check: run on every page so bfcache / pre-existing tabs are covered.
  async pageStatus({ url }) {
    const key = siteFor(url);
    if (!key) return { gated: false };
    if (blockNow(key)) return { gated: true, pause: pauseUrl(url, "blocked") };
    if (!hasAllowance(key)) return { gated: true, pause: pauseUrl(url, "gate") };
    return {
      gated: false,
      key,
      expiresAt: allowances[key].expiresAt,
      showTimer: settings.showTimer !== false
    };
  },

  async endSession({ key }) {
    endAllowance(key, "ended");
    return { ok: true };
  },

  async summary() {
    const day = stats[TH.todayKey()] || {};
    const active = {};
    for (const [k, a] of Object.entries(allowances)) {
      if (a.expiresAt > Date.now()) active[k] = a.expiresAt;
    }
    const blocked = {};
    for (const key of Object.keys(settings.sites)) {
      const r = blockNow(key);
      if (r) blocked[key] = r.label;
    }
    const liveBlocks = {};
    for (const [k, until] of Object.entries(blocks)) if (until > Date.now()) liveBlocks[k] = until;
    return { day, active, sites: settings.sites, blocked, blocks: liveBlocks };
  },

  // "Block for…" — target is "*" (every gated site) or one site key.
  // Extends an existing lock, never shortens it, and there's no way to cancel.
  async startBlock({ target, minutes }) {
    minutes = Math.max(1, Math.min(Number(minutes) || 0, 7 * 1440));
    if (target !== "*" && !settings.sites[target]) return { ok: false, error: "unknown site" };
    const until = Date.now() + minutes * 60000;
    blocks[target] = Math.max(blocks[target] || 0, until);
    browser.storage.local.set({ blocks });
    // Kick anything currently open on the affected sites.
    for (const key of Object.keys(settings.sites)) {
      if (target === "*" || target === key) {
        if (allowances[key]) endAllowance(key, "blocked");
        else sendTabsToPause(key, "blocked");
      }
    }
    return { ok: true, until: blocks[target] };
  },

  // Settings lock: the page must sit through a countdown before it can edit.
  // Kept in memory only, so restarting the browser locks it again.
  async settingsLock() {
    return {
      unlockedUntil: settingsUnlockedUntil > Date.now() ? settingsUnlockedUntil : 0,
      delaySec: Math.max(0, Number(settings.settingsDelaySec ?? 30)),
      unlockMin: Math.max(1, Number(settings.settingsUnlockMin ?? 5))
    };
  },

  async unlockSettings() {
    const min = Math.max(1, Number(settings.settingsUnlockMin ?? 5));
    settingsUnlockedUntil = Date.now() + min * 60000;
    return { unlockedUntil: settingsUnlockedUntil };
  },

  async lockSettings() {
    endSession();
    return { ok: true };
  },

  async committedState() {
    return { schedules: committed.schedules, modes: committed.modes, sessionOpen: sessionOpen() };
  },

  async blockInfo() {
    const liveBlocks = {};
    for (const [k, until] of Object.entries(blocks)) if (until > Date.now()) liveBlocks[k] = until;
    return { blocks: liveBlocks };
  },

  async allStats() {
    return { stats };
  },

  async resetStats() {
    stats = {};
    await browser.storage.local.set({ stats });
    return { ok: true };
  }
};

browser.runtime.onMessage.addListener((msg, sender) => {
  const fn = handlers[msg && msg.type];
  if (!fn) return undefined;
  return (async () => {
    while (!ready) await new Promise((r) => setTimeout(r, 50));
    return fn(msg, sender);
  })();
});

browser.runtime.onInstalled.addListener((details) => {
  if (details.reason === "install") {
    // First run: let setup happen without a countdown. Locks as normal afterwards.
    settingsUnlockedUntil = Date.now() + 15 * 60000;
    browser.runtime.openOptionsPage();
  }
});

load();
