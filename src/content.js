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

  function atChannelStart() {
    // Discord shows a "Welcome to #channel" / "This is the beginning" block at the top of history.
    return !!document.querySelector(
      '[class*="emptyChannel"], [class*="beginningOfChannel"], [data-list-item-id*="beginning"], [class*="chatStart"]'
    );
  }

  function oldestCollected() {
    let oldest = null;
    for (const m of state.messages.values()) if (!oldest || BigInt(m.id) < BigInt(oldest.id)) oldest = m;
    return oldest;
  }

  async function scrollBack(opts) {
    const { maxMessages = 0, since = null, idleTries = 8 } = opts || {};
    const sinceMs = since ? Date.parse(since) : null;
    state.running = true;
    state.stopRequested = false;
    state.lastError = null;
    let quiet = 0;
    try {
      collect();
      while (!state.stopRequested) {
        const el = scroller();
        if (!el) throw new Error("Couldn't find the message list. Open a channel first.");
        el.scrollTop = 0;
        el.dispatchEvent(new Event("scroll"));
        await sleep(900);
        const added = collect();

        if (atChannelStart()) {
          collect();
          state.reachedStart = true;
          break;
        }
        if (maxMessages && state.messages.size >= maxMessages) break;
        const oldest = oldestCollected();
        if (sinceMs && oldest && Date.parse(oldest.timestamp) < sinceMs) break;

        quiet = added ? 0 : quiet + 1;
        if (quiet >= idleTries) break; // nothing new for a while: top reached or Discord stopped loading
      }
    } catch (e) {
      state.lastError = String(e.message || e);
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
      error: state.lastError,
      channel: info,
    };
  }

  // Keep catching messages while the user scrolls by hand too.
  const observer = new MutationObserver(() => {
    if (!state.running) collect();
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
