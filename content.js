/* global browser */
// Runs on every page. Two jobs:
// 1. Catch gated sites that slipped past the network gate (back/forward cache,
//    tabs that were open before the site was added).
// 2. Show a small countdown pill while an access window is running.
(() => {
  if (window.top !== window) return;

  let host = null;
  let timerId = null;

  async function check() {
    let res;
    try {
      res = await browser.runtime.sendMessage({ type: "pageStatus", url: location.href });
    } catch (e) {
      return;
    }
    if (!res) return;
    if (res.gated) {
      location.replace(res.pause);
      return;
    }
    if (res.expiresAt && res.showTimer) showPill(res.key, res.expiresAt);
    else removePill();
  }

  function showPill(key, expiresAt) {
    if (!host) {
      host = document.createElement("div");
      host.style.cssText = "all:initial;position:fixed;z-index:2147483647;right:16px;bottom:16px;";
      const root = host.attachShadow({ mode: "closed" });
      root.innerHTML = `
        <style>
          .pill{font:600 13px/1 -apple-system,BlinkMacSystemFont,"Segoe UI",Inter,sans-serif;
            display:flex;align-items:center;gap:10px;padding:8px 10px 8px 14px;border-radius:999px;
            background:rgba(22,24,29,.88);color:#e9ece8;backdrop-filter:blur(8px);
            box-shadow:0 6px 24px rgba(0,0,0,.25);border:1px solid rgba(255,255,255,.08);
            transition:opacity .2s; opacity:.55; cursor:default; user-select:none}
          .pill:hover{opacity:1}
          .dot{width:8px;height:8px;border-radius:50%;background:#8fd6b4}
          .low .dot{background:#f2b36b}
          .t{font-variant-numeric:tabular-nums;min-width:38px}
          button{all:unset;font:600 12px/1 inherit;padding:6px 10px;border-radius:999px;
            background:rgba(255,255,255,.1);cursor:pointer;color:#e9ece8}
          button:hover{background:rgba(255,255,255,.2)}
        </style>
        <div class="pill"><span class="dot"></span><span class="t"></span><button title="End this session now">Done</button></div>`;
      const pill = root.querySelector(".pill");
      const t = root.querySelector(".t");
      root.querySelector("button").addEventListener("click", () => {
        browser.runtime.sendMessage({ type: "endSession", key });
      });
      const render = () => {
        const left = Math.max(0, (expiresAt - Date.now()) / 1000);
        const m = Math.floor(left / 60);
        const s = Math.floor(left % 60);
        t.textContent = `${m}:${String(s).padStart(2, "0")}`;
        pill.classList.toggle("low", left < 60);
      };
      render();
      timerId = setInterval(render, 1000);
      (document.body || document.documentElement).appendChild(host);
    }
  }

  function removePill() {
    if (host) host.remove();
    host = null;
    clearInterval(timerId);
  }

  check();
  window.addEventListener("pageshow", (e) => {
    if (e.persisted) {
      removePill();
      check();
    }
  });
})();
