/* global TH, browser */
"use strict";
const $ = (id) => document.getElementById(id);

async function render() {
  const { day, active, sites, blocked, blocks } = await browser.runtime.sendMessage({ type: "summary" });
  renderLocks(blocks, sites);
  let opens = 0, back = 0, secs = 0;
  const rows = Object.entries(day).sort((a, b) => b[1].seconds - a[1].seconds);
  for (const [, s] of rows) { opens += s.opens; back += s.turnedBack; secs += s.seconds; }
  $("tOpens").textContent = opens;
  $("tBack").textContent = back;
  $("tTime").textContent = TH.fmtDuration(secs);

  const list = $("list");
  list.innerHTML = "";
  for (const [site, s] of rows) {
    const li = document.createElement("li");
    const name = document.createElement("span");
    name.textContent = site;
    const meta = document.createElement("span");
    meta.className = "meta";
    if (blocked[site]) {
      meta.className = "blocked";
      meta.textContent = blocked[site];
    } else if (active[site]) {
      meta.className = "live";
      meta.textContent = `${TH.fmtClock((active[site] - Date.now()) / 1000)} left`;
    } else {
      meta.textContent = `${s.opens} opens · ${TH.fmtDuration(s.seconds)}`;
    }
    li.append(name, meta);
    list.appendChild(li);
  }
  $("empty").classList.toggle("hidden", rows.length > 0);

  // Current tab shortcut
  const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
  let host = "";
  try {
    const u = new URL(tab.url);
    if (u.protocol === "http:" || u.protocol === "https:") host = TH.normalizeDomain(u.hostname);
  } catch (e) { /* not a web page */ }
  if (!host) return;
  const key = TH.matchSite(host, sites);
  $("current").classList.remove("hidden");
  $("curHost").textContent = key || host;
  const btn = $("curAction");
  if (key && active[key]) {
    btn.textContent = "End session";
    btn.onclick = async () => {
      await browser.runtime.sendMessage({ type: "endSession", key });
      window.close();
    };
  } else if (key && blocked[key]) {
    btn.textContent = `Blocked · ${blocked[key]}`;
    btn.disabled = true;
  } else if (key) {
    btn.textContent = "Already gated";
    btn.disabled = true;
  } else {
    btn.textContent = "Gate this site";
    btn.className = "primary";
    btn.onclick = async () => {
      const { settings } = await browser.storage.local.get("settings");
      settings.sites[host] = { enabled: true };
      await browser.storage.local.set({ settings });
      browser.tabs.reload(tab.id);
      window.close();
    };
  }
}

// ---------- Block for… ----------

let pendingMinutes = null;
let targetsFilled = false;

function renderLocks(blocks, sites) {
  const sel = $("lockTarget");
  if (!targetsFilled) {
    for (const key of Object.keys(sites).sort()) {
      if (sites[key].enabled === false) continue;
      const o = document.createElement("option");
      o.value = key;
      o.textContent = key;
      sel.appendChild(o);
    }
    targetsFilled = true;
  }
  const ul = $("locks");
  ul.innerHTML = "";
  for (const [k, until] of Object.entries(blocks).sort((a, b) => b[1] - a[1])) {
    const li = document.createElement("li");
    const name = document.createElement("span");
    name.textContent = k === "*" ? "All gated sites" : k;
    const left = document.createElement("span");
    left.className = "live";
    left.textContent = `${TH.fmtLong((until - Date.now()) / 1000)} · until ${TH.fmtWhen(until)}`;
    li.append(name, left);
    ul.appendChild(li);
  }
}

function fmtMinutes(m) {
  const h = Math.floor(m / 60), r = m % 60;
  return h ? (r ? `${h}h ${r}m` : `${h}h`) : `${m}m`;
}

function showCustom(open) {
  $("lockChips").classList.toggle("hidden", open);
  $("customRow").classList.toggle("hidden", !open);
  if (open) $("lockCustom").focus();
}

$("lockChips").addEventListener("click", (e) => {
  const b = e.target.closest("button");
  if (!b) return;
  if (b.dataset.m === "custom") return showCustom(true);
  askConfirm(Number(b.dataset.m));
});
$("customRow").addEventListener("submit", (e) => {
  e.preventDefault();
  const m = Number($("lockCustom").value);
  if (!(m > 0)) {
    $("lockCustom").focus();
    return;
  }
  askConfirm(m);
});
$("lockCustom").addEventListener("input", () => {
  $("customNext").disabled = !(Number($("lockCustom").value) > 0);
});
$("customNext").disabled = true;
$("customCancel").addEventListener("click", () => {
  $("lockCustom").value = "";
  $("customNext").disabled = true;
  showCustom(false);
  $("lockConfirm").classList.add("hidden");
});

function askConfirm(m) {
  pendingMinutes = Math.min(Math.round(m), 7 * 1440);
  const sel = $("lockTarget");
  const what = sel.value === "*" ? "all gated sites" : sel.value;
  const until = TH.fmtWhen(Date.now() + pendingMinutes * 60000);
  $("lockConfirmText").textContent = `Block ${what} for ${fmtMinutes(pendingMinutes)} (until ${until})? This can't be undone.`;
  $("lockConfirm").classList.remove("hidden");
}
$("lockCancel").addEventListener("click", () => {
  pendingMinutes = null;
  $("lockConfirm").classList.add("hidden");
});
$("lockGo").addEventListener("click", async () => {
  if (!pendingMinutes) return;
  await browser.runtime.sendMessage({ type: "startBlock", target: $("lockTarget").value, minutes: pendingMinutes });
  pendingMinutes = null;
  $("lockConfirm").classList.add("hidden");
  $("lockCustom").value = "";
  $("customNext").disabled = true;
  showCustom(false);
  render();
});

$("settings").addEventListener("click", () => {
  browser.runtime.openOptionsPage();
  window.close();
});

render();
setInterval(render, 1000);
