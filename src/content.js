// Collects messages as Discord renders them and downloads the export.
// Discord only keeps ~50 messages in the page at a time, so we scroll up and
// record each batch before it is unloaded.
(function () {
  "use strict";
  const DLE = window.DLE;

  const state = {
    running: false,
    stopRequested: false,
    messages: new Map(), // id -> message
    channelKey: null,
    reachedStart: false,
    lastError: null,
  };

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  function currentChannelKey() {
    const info = DLE.channelInfo(document, location);
    return `${info.guildId}/${info.channelId}`;
  }

  // New channel: start a fresh collection.
  function ensureChannel() {
    const key = currentChannelKey();
    if (key !== state.channelKey) {
      state.channelKey = key;
      state.messages.clear();
      state.reachedStart = false;
    }
  }

  function collect() {
    ensureChannel();
    let added = 0;
    for (const m of DLE.parseVisible(document)) {
      const prev = state.messages.get(m.id);
      // A grouped message seen without its header has no author; keep the better copy.
      if (!prev || (!prev.author && m.author)) {
        if (!prev) added++;
        state.messages.set(m.id, m);
      }
    }
    return added;
  }

  function scroller() {
    const list = document.querySelector('ol[data-list-id="chat-messages"]') ||
      document.querySelector('li[id^="chat-messages-"]')?.parentElement;
    let el = list;
    while (el && el !== document.body) {
      const oy = getComputedStyle(el).overflowY;
      if ((oy === "auto" || oy === "scroll") && el.scrollHeight > el.clientHeight) return el;
      el = el.parentElement;
    }
    return null;
  }

  function firstRowId() {
    const li = document.querySelector('li[id^="chat-messages-"]');
    return li ? li.id : null;
  }

  // Only checked once Discord stops loading older messages, so a stray matching
  // element elsewhere on the page can't end the scroll early.
  function startOfChannelShown(el) {
    const firstRow = el.querySelector('li[id^="chat-messages-"]');
    if (!firstRow) return false;
    for (const node of el.querySelectorAll("h1, h2, h3, div")) {
      if (node === firstRow || firstRow.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING) break;
      if (node.contains(firstRow)) continue; // wrappers around the whole list
      if (/welcome to|beginning of|start of the|this is the start/i.test(node.textContent || "")) return true;
    }
    return false;
  }

  // Discord holds off loading older messages until it sees real-looking user
  // activity (the "wiggle the mouse" effect), so imitate a small wheel + mouse move.
  function nudge(el) {
    const r = el.getBoundingClientRect();
    const x = r.left + r.width / 2, y = r.top + Math.min(200, r.height / 2);
    const opts = { bubbles: true, cancelable: true, clientX: x, clientY: y, view: window };
    for (const type of ["pointermove", "mousemove", "mouseover"]) {
      el.dispatchEvent(new (type.startsWith("pointer") ? PointerEvent : MouseEvent)(type, opts));
    }
    el.dispatchEvent(new WheelEvent("wheel", { ...opts, deltaY: -120, deltaMode: 0 }));
    el.scrollTop = el.scrollTop + 2;
    el.dispatchEvent(new Event("scroll"));
    el.scrollTop = 0;
    el.dispatchEvent(new Event("scroll"));
  }

  function waitFor(cond, ms, el) {
    return new Promise((resolve) => {
      const t0 = Date.now();
      let lastNudge = t0;
      const tick = () => {
        if (cond()) return resolve(true);
        if (Date.now() - t0 >= ms || state.stopRequested) return resolve(false);
        if (el && Date.now() - lastNudge > 600) {
          nudge(el);
          lastNudge = Date.now();
        }
        setTimeout(tick, 150);
      };
      tick();
    });
  }

  function oldestCollected() {
    let oldest = null;
    for (const m of state.messages.values()) if (!oldest || BigInt(m.id) < BigInt(oldest.id)) oldest = m;
    return oldest;
  }

  async function scrollBack(opts) {
    const { maxMessages = 0, since = null, idleTries = 4 } = opts || {};
    const sinceMs = since ? Date.parse(since) : null;
    state.running = true;
    state.stopRequested = false;
    state.lastError = null;
    state.stopReason = null;
    state.scrolls = 0;
    let quiet = 0;
    try {
      collect();
      while (!state.stopRequested) {
        const el = scroller();
        if (!el) throw new Error("Couldn't find the message list. Open a channel and try again.");
        const before = firstRowId();
        // Jump to the top, then wait until Discord swaps in older messages.
        el.scrollTop = 0;
        el.dispatchEvent(new Event("scroll"));
        nudge(el);
        state.scrolls++;
        const loaded = await waitFor(() => firstRowId() !== before, 8000, el);
        await sleep(250); // let the batch finish rendering
        const added = collect();

        if (maxMessages && state.messages.size >= maxMessages) { state.stopReason = "limit"; break; }
        const oldest = oldestCollected();
        if (sinceMs && oldest && Date.parse(oldest.timestamp) < sinceMs) { state.stopReason = "date"; break; }

        if (loaded || added) {
          quiet = 0;
          continue;
        }
        if (startOfChannelShown(el)) { state.reachedStart = true; state.stopReason = "start"; break; }
        // Nothing loaded: nudge down and back up, Discord sometimes needs a fresh scroll.
        quiet++;
        if (quiet >= idleTries) { state.stopReason = "nothing more loaded"; break; }
        el.scrollTop = Math.min(400, el.scrollHeight);
        el.dispatchEvent(new Event("scroll"));
        await sleep(600 * quiet);
      }
      if (state.stopRequested && !state.stopReason) state.stopReason = "stopped";
    } catch (e) {
      state.lastError = String(e.message || e);
      state.stopReason = "error";
    } finally {
      state.running = false;
    }
  }

  function filtered(since) {
    const sinceMs = since ? Date.parse(since) : null;
    const all = [...state.messages.values()];
    return sinceMs ? all.filter((m) => Date.parse(m.timestamp) >= sinceMs) : all;
  }

  function download(format, since) {
    collect();
    const info = DLE.channelInfo(document, location);
    const messages = filtered(since);
    if (!messages.length) return { ok: false, error: "No messages collected yet." };
    const out = DLE.render(format, info, messages);
    const safe = (s) => String(s || "").replace(/[^\w\-]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 60);
    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-");
    const name = `discord_${safe(info.guildName) || info.guildId}_${safe(info.channelName) || info.channelId}_${stamp}.${out.ext}`;
    const blob = new Blob([out.data], { type: `${out.mime};charset=utf-8` });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
    return { ok: true, file: name, count: messages.length };
  }

  function status() {
    ensureChannel();
    const info = DLE.channelInfo(document, location);
    const oldest = oldestCollected();
    return {
      running: state.running,
      count: state.messages.size,
      oldest: oldest ? oldest.timestamp : null,
      reachedStart: state.reachedStart,
      stopReason: state.stopReason || null,
      scrolls: state.scrolls || 0,
      error: state.lastError,
      channel: info,
      debug: {
        version: chrome?.runtime?.getManifest?.().version,
        rowsOnPage: document.querySelectorAll('li[id^="chat-messages-"]').length,
        scrollerFound: !!scroller(),
        scrollTop: scroller() ? Math.round(scroller().scrollTop) : null,
      },
    };
  }

  // Keep catching messages while the user scrolls by hand too (debounced: Discord's page changes constantly).
  let pending = null;
  const observer = new MutationObserver(() => {
    if (state.running || pending) return;
    pending = setTimeout(() => {
      pending = null;
      if (!state.running) collect();
    }, 400);
  });
  const startObserving = () => {
    const target = document.querySelector('[class*="chatContent"]') || document.body;
    observer.observe(target, { childList: true, subtree: true });
  };
  startObserving();

  const api = {
    status: () => status(),
    collect: () => ({ added: collect(), ...status() }),
    start: (msg) => {
      if (!state.running) scrollBack(msg);
      return status();
    },
    stop: () => {
      state.stopRequested = true;
      return status();
    },
    clear: () => {
      state.messages.clear();
      state.reachedStart = false;
      return status();
    },
    download: (msg) => download(msg.format, msg.since),
  };

  if (typeof chrome !== "undefined" && chrome.runtime && chrome.runtime.onMessage) {
    chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
      const fn = api[msg && msg.type];
      try {
        sendResponse(fn ? fn(msg) : { ok: false, error: "unknown command" });
      } catch (e) {
        sendResponse({ ok: false, error: String(e.message || e) });
      }
    });
  }

  window.DLE.api = api; // used by the tests
})();
