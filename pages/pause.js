/* global TH, browser */
"use strict";

const params = new URLSearchParams(location.search);
const reason = params.get("r") || "gate";
let target = params.get("u") || "";

// Only ever send people on to a real web page.
try {
  const t = new URL(target);
  if (t.protocol !== "http:" && t.protocol !== "https:") target = "";
} catch (e) {
  target = "";
}

const $ = (id) => document.getElementById(id);
const ordinal = (n) => {
  const s = ["th", "st", "nd", "rd"], v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
};

const COPY = {
  gate: ["Take a breath.", "Do you really need this right now?"],
  expired: ["Time's up.", "Your session ended. Still want more?"],
  limit: ["That's today's time.", "You've used your daily allowance here."],
  ended: ["Session ended.", "Nice. Want to go do something else?"],
  blocked: ["Blocked.", "Not right now."]
};

let info = null;

async function init() {
  if (!target) {
    $("title").textContent = "Nothing to open.";
    $("sub").textContent = "";
    $("orbWrap").classList.add("hidden");
    return;
  }

  info = await browser.runtime.sendMessage({
    type: "gateInfo",
    url: target,
    countAttempt: reason === "gate"
  });

  // Site was removed or disabled since we got here: just go.
  if (!info || !info.key) return location.replace(target);
  // Already have an open window (e.g. another tab just unlocked it).
  if (info.allowed && reason === "gate" && !info.block) return location.replace(target);
  // Was blocked, isn't any more: go back through the normal gate.
  if (reason === "blocked" && !info.block) return location.replace(target);

  $("site").textContent = info.key;
  document.title = `${info.key} · Take a breath`;
  const [title, sub] = COPY[reason] || COPY.gate;
  $("title").textContent = title;
  $("sub").textContent = sub;
  renderStats();

  if (info.block) return showBlocked();
  if (info.limit) return showLimit();
  if (reason === "ended") {
    $("orbWrap").classList.add("done");
    $("count").textContent = "";
    $("breathText").textContent = "✓";
    $("nevermind").textContent = "Close tab";
    return;
  }
  runCountdown(info.delaySec, () => showDurations($("durations"), info.durations, false));
}

function renderStats() {
  const t = info.today;
  const bits = [];
  const opens = t.opens;
  if (opens === 0) bits.push("No opens yet today");
  else bits.push(`Opened ${opens}× today`);
  if (t.seconds >= 30) bits.push(`${TH.fmtDuration(t.seconds)} spent`);
  if (t.turnedBack > 0) bits.push(`turned back ${t.turnedBack}×`);
  const limits = [];
  if (info.cfg.maxOpens > 0) limits.push(`${Math.max(0, info.cfg.maxOpens - opens)} opens left`);
  if (info.cfg.maxMinutes > 0) {
    limits.push(`${TH.fmtDuration(Math.max(0, info.cfg.maxMinutes * 60 - t.seconds))} left`);
  }
  $("stats").textContent = bits.join(" · ") + (limits.length ? " — " + limits.join(", ") : "");
  if (reason === "gate" && opens > 0) {
    $("sub").textContent = `This would be your ${ordinal(opens + 1)} visit today. Do you really need it?`;
  }
}

// Countdown only advances while this tab is visible: no waiting it out in the background.
function runCountdown(seconds, onDone) {
  const orbWrap = $("orbWrap");
  const count = $("count");
  const breath = $("breathText");
  const start = performance.now();
  let remainingMs = seconds * 1000;
  let last = performance.now();

  if (seconds <= 0) {
    orbWrap.classList.add("done");
    breath.textContent = "";
    count.textContent = "";
    return onDone();
  }

  const frame = (now) => {
    const dt = now - last;
    last = now;
    if (!document.hidden && document.hasFocus()) remainingMs -= dt;

    const phase = ((now - start) % 8000) / 8000;
    breath.textContent = phase < 0.5 ? "Breathe in" : "Breathe out";
    count.textContent = Math.max(0, Math.ceil(remainingMs / 1000));

    if (remainingMs <= 0) {
      orbWrap.classList.add("done");
      breath.textContent = "Your call";
      count.textContent = "";
      onDone();
      return;
    }
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}

function showDurations(container, durations, override) {
  container.innerHTML = "";
  if (!durations.length) durations = [5];
  for (const m of durations) {
    const b = document.createElement("button");
    b.textContent = m === 1 ? "1 min" : `${m} min`;
    b.addEventListener("click", () => grant(m, override));
    container.appendChild(b);
  }
  if (!override) $("choose").classList.remove("hidden");
}

async function grant(minutes, override) {
  const res = await browser.runtime.sendMessage({ type: "grant", key: info.key, minutes, override });
  // On failure (e.g. a schedule started meanwhile) the gate will show the right screen.
  location.replace(target);
  void res;
}

function showBlocked() {
  const b = info.block;
  const orb = $("orbWrap");
  orb.classList.add("blocked");
  $("breathText").textContent = "Blocked";
  $("title").textContent = b.type === "always" ? `${info.key} is blocked.` : "Blocked for now.";
  $("sub").textContent = b.type === "timed" ? "You locked this yourself. Future you says thanks." : "";
  $("blockReason").textContent = b.label;
  $("blocked").classList.remove("hidden");
  $("nevermind").textContent = "Close tab";

  const untilEl = $("blockUntil");
  const count = $("count");
  const render = () => {
    if (b.type === "always") {
      untilEl.textContent = "Turn this off in Breathgate settings.";
      count.textContent = "";
      return;
    }
    if (b.until === null) {
      untilEl.textContent = "Blocked for the next week at least.";
      count.textContent = "";
      return;
    }
    const left = (b.until - Date.now()) / 1000;
    untilEl.textContent = `Opens again at ${TH.fmtWhen(b.until)}`;
    count.textContent = TH.fmtLong(left);
    count.style.fontSize = left >= 3600 ? "22px" : "";
  };
  render();
  setInterval(render, 1000);

  // Check every 15s whether the block has lifted (or the schedule changed).
  setInterval(async () => {
    const fresh = await browser.runtime.sendMessage({ type: "gateInfo", url: target, countAttempt: false });
    if (!fresh || !fresh.block) location.replace(target);
    else b.until = fresh.block.until;
  }, 15000);
}

function showLimit() {
  $("orbWrap").classList.add("done");
  $("breathText").textContent = "Limit";
  $("count").textContent = "";
  $("title").textContent = "That's enough for today.";
  $("sub").textContent = "";
  const msg = info.limit === "opens"
    ? `You've used all ${info.cfg.maxOpens} opens for ${info.key} today.`
    : `You've used your ${info.cfg.maxMinutes} minutes on ${info.key} today.`;
  $("limitMsg").textContent = msg;
  $("phrase").textContent = info.overridePhrase;
  $("limit").classList.remove("hidden");

  const input = $("phraseInput");
  const box = $("overrideDurations");
  const norm = (s) => s.trim().toLowerCase().replace(/\s+/g, " ");
  input.addEventListener("paste", (e) => e.preventDefault());
  input.addEventListener("input", () => {
    if (norm(input.value) === norm(info.overridePhrase)) {
      input.disabled = true;
      // Overrides only hand out short windows.
      showDurations(box, [1, 5], true);
    }
  });
}

$("nevermind").addEventListener("click", async () => {
  if (info && info.key && reason !== "ended" && !info.block) {
    await browser.runtime.sendMessage({ type: "turnBack", key: info.key });
  }
  if ((reason === "gate" || reason === "blocked") && history.length > 1) history.back();
  else browser.runtime.sendMessage({ type: "leaveTab" });
});

document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") $("nevermind").click();
});

init();
