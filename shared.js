// Shared helpers used by the background script and extension pages.
/* exported TH */
const TH = (() => {
  const DEFAULT_SETTINGS = {
    defaults: {
      delaySec: 10,          // base wait before the "open" buttons appear
      progressiveStep: 5,    // extra seconds added per open already used today
      maxDelaySec: 60,
      maxOpens: 0,           // 0 = unlimited
      maxMinutes: 0,         // 0 = unlimited
      durations: [1, 5, 15, 30]
    },
    showTimer: true,
    settingsDelaySec: 30,  // countdown before the settings page unlocks
    settingsUnlockMin: 5,  // how long settings stay editable after that
    strict: true,          // can't edit/remove blocks or schedules while they're active
    schedules: [],
    overridePhrase: "I am choosing to spend my time here",
    sites: {
      "youtube.com": { enabled: true },
      "instagram.com": { enabled: true },
      "x.com": { enabled: true },
      "reddit.com": { enabled: true },
      "tiktok.com": { enabled: true }
    }
  };

  function normalizeDomain(input) {
    if (!input) return "";
    let s = String(input).trim().toLowerCase();
    try {
      if (!/^[a-z]+:\/\//.test(s)) s = "https://" + s;
      s = new URL(s).hostname;
    } catch (e) {
      return "";
    }
    return s.replace(/^www\./, "").replace(/\.$/, "");
  }

  // Returns the configured site key that covers this hostname, or null.
  // "youtube.com" covers youtube.com, www.youtube.com, m.youtube.com, etc.
  // The most specific match wins.
  function matchSite(hostname, sites) {
    const host = normalizeDomain(hostname);
    if (!host) return null;
    let best = null;
    for (const key of Object.keys(sites || {})) {
      if (host === key || host.endsWith("." + key)) {
        if (!best || key.length > best.length) best = key;
      }
    }
    return best;
  }

  function resolveSiteConfig(settings, key) {
    const d = settings.defaults;
    const s = (settings.sites && settings.sites[key]) || {};
    const pick = (v, fallback) => (v === null || v === undefined || v === "" ? fallback : Number(v));
    return {
      enabled: s.enabled !== false,
      mode: s.mode === "block" ? "block" : "pause",
      delaySec: pick(s.delaySec, d.delaySec),
      maxOpens: pick(s.maxOpens, d.maxOpens),
      maxMinutes: pick(s.maxMinutes, d.maxMinutes)
    };
  }

  function todayKey(date = new Date()) {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, "0");
    const d = String(date.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  }

  function emptyDay() {
    return { attempts: 0, opens: 0, turnedBack: 0, seconds: 0 };
  }

  function fmtDuration(totalSec) {
    totalSec = Math.max(0, Math.round(totalSec));
    const h = Math.floor(totalSec / 3600);
    const m = Math.floor((totalSec % 3600) / 60);
    const s = totalSec % 60;
    if (h) return `${h}h ${m}m`;
    if (m) return `${m}m${s && m < 10 ? " " + s + "s" : ""}`;
    return `${s}s`;
  }

  function fmtClock(totalSec) {
    totalSec = Math.max(0, Math.ceil(totalSec));
    const m = Math.floor(totalSec / 60);
    const s = totalSec % 60;
    return `${m}:${String(s).padStart(2, "0")}`;
  }

  // ---------- schedules & hard blocks ----------
  // schedule: { id, name, enabled, type: "block"|"allow", days: [0-6, Sun=0],
  //             start: "HH:MM", end: "HH:MM", sites: [] (empty = every gated site) }
  // An end at or before the start runs past midnight; start == end means all day.

  function hm(str) {
    const [h, m] = String(str || "0:0").split(":").map(Number);
    return (h || 0) * 60 + (m || 0);
  }

  function inWindow(sch, date) {
    const days = sch.days || [];
    const dow = date.getDay();
    const prev = (dow + 6) % 7;
    const mins = date.getHours() * 60 + date.getMinutes();
    const start = hm(sch.start);
    const end = hm(sch.end);
    if (start === end) return days.includes(dow);
    if (start < end) return days.includes(dow) && mins >= start && mins < end;
    return (days.includes(dow) && mins >= start) || (days.includes(prev) && mins < end);
  }

  function scheduleCovers(sch, key) {
    return !sch.sites || sch.sites.length === 0 || sch.sites.includes(key);
  }

  // Is this schedule blocking right now (for the sites it covers)?
  function scheduleBlocking(sch, date) {
    if (sch.enabled === false || !(sch.days || []).length) return false;
    const inside = inWindow(sch, date);
    return sch.type === "allow" ? !inside : inside;
  }

  // Why is `key` hard-blocked at `date`? Returns {type, label} or null.
  // blocks: { "*": untilMs, "<site>": untilMs } from the "Block for…" lock.
  function blockReasonAt(key, date, settings, blocks) {
    const cfg = resolveSiteConfig(settings, key);
    if (!cfg.enabled) return null;
    if (cfg.mode === "block") return { type: "always", label: "Always blocked" };
    const t = date.getTime();
    blocks = blocks || {};
    if ((blocks["*"] && blocks["*"] > t) || (blocks[key] && blocks[key] > t)) {
      return { type: "timed", label: "Focus block" };
    }
    for (const sch of settings.schedules || []) {
      if (scheduleCovers(sch, key) && scheduleBlocking(sch, date)) {
        return {
          type: "schedule",
          label: sch.type === "allow" ? `${sch.name} (outside allowed hours)` : sch.name
        };
      }
    }
    return null;
  }

  // When does the block on `key` lift? Scans forward minute by minute (max 8 days).
  // Returns a ms timestamp, or null if it never lifts in that span.
  function blockedUntil(key, settings, blocks, from = new Date()) {
    if (!blockReasonAt(key, from, settings, blocks)) return from.getTime();
    const t = new Date(from);
    t.setSeconds(0, 0);
    for (let i = 0; i < 8 * 1440; i++) {
      t.setMinutes(t.getMinutes() + 1);
      if (!blockReasonAt(key, t, settings, blocks)) return t.getTime();
    }
    return null;
  }

  function fmtWhen(ms) {
    if (ms === null || ms === undefined) return "further notice";
    const d = new Date(ms);
    const time = d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
    const today = new Date();
    const tomorrow = new Date();
    tomorrow.setDate(today.getDate() + 1);
    if (d.toDateString() === today.toDateString()) return time;
    if (d.toDateString() === tomorrow.toDateString()) return `tomorrow ${time}`;
    return `${d.toLocaleDateString(undefined, { weekday: "short" })} ${time}`;
  }

  function fmtLong(totalSec) {
    totalSec = Math.max(0, Math.ceil(totalSec));
    const h = Math.floor(totalSec / 3600);
    const m = Math.floor((totalSec % 3600) / 60);
    const s = totalSec % 60;
    const pad = (n) => String(n).padStart(2, "0");
    return h ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
  }

  return {
    hm,
    inWindow,
    scheduleCovers,
    scheduleBlocking,
    blockReasonAt,
    blockedUntil,
    fmtWhen,
    fmtLong,
    DEFAULT_SETTINGS,
    normalizeDomain,
    matchSite,
    resolveSiteConfig,
    todayKey,
    emptyDay,
    fmtDuration,
    fmtClock
  };
})();
