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
    const current = state.channelKey.split("/")[1];
    let added = 0;
    for (const m of DLE.parseVisible(document)) {
      if (current && current !== "null" && m.channelId !== current) continue; // leftovers from the previous view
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

  function lastRowId() {
    const rows = document.querySelectorAll('li[id^="chat-messages-"]');
    return rows.length ? rows[rows.length - 1].id : null;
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
  function nudge(el, down) {
    const r = el.getBoundingClientRect();
    const x = r.left + r.width / 2, y = r.top + Math.min(200, r.height / 2);
    const opts = { bubbles: true, cancelable: true, clientX: x, clientY: y, view: window };
    for (const type of ["pointermove", "mousemove", "mouseover"]) {
      el.dispatchEvent(new (type.startsWith("pointer") ? PointerEvent : MouseEvent)(type, opts));
    }
    el.dispatchEvent(new WheelEvent("wheel", { ...opts, deltaY: down ? 120 : -120, deltaMode: 0 }));
    el.scrollTop = el.scrollTop + (down ? -2 : 2);
    el.dispatchEvent(new Event("scroll"));
    el.scrollTop = down ? el.scrollHeight : 0;
    el.dispatchEvent(new Event("scroll"));
  }

  function waitFor(cond, ms, el, down) {
    return new Promise((resolve) => {
      const t0 = Date.now();
      let lastNudge = t0;
      const tick = () => {
        if (cond()) return resolve(true);
        if (Date.now() - t0 >= ms || state.stopRequested) return resolve(false);
        if (el && Date.now() - lastNudge > 600) {
          nudge(el, down);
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
    // startId: a message known to be the first one (a forum post's opening message has the thread's id)
    const { maxMessages = 0, since = null, idleTries = 4, startId = null, keepRunning = false } = opts || {};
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
        if (startId && state.messages.has(startId)) { state.reachedStart = true; state.stopReason = "start"; break; }
        const el = scroller();
        if (!el) {
          // Short threads fit on screen and have nothing to scroll.
          if (document.querySelector('li[id^="chat-messages-"]')) { collect(); state.reachedStart = true; state.stopReason = "start"; break; }
          throw new Error("Couldn't find the message list. Open a channel and try again.");
        }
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
      if (!keepRunning) state.running = false;
    }
  }

  // Forum posts open at their first message, so newer replies load as you scroll DOWN.
  async function scrollForward(opts) {
    const { maxMessages = 0, idleTries = 2 } = opts || {};
    let quiet = 0;
    while (!state.stopRequested) {
      const el = scroller();
      if (!el) { collect(); break; }
      const before = lastRowId();
      el.scrollTop = el.scrollHeight;
      el.dispatchEvent(new Event("scroll"));
      nudge(el, true);
      state.scrolls++;
      const loaded = await waitFor(() => lastRowId() !== before, quiet ? 2500 : 4000, el, true);
      await sleep(250);
      const added = collect();
      if (maxMessages && state.messages.size >= maxMessages) { state.stopReason = "limit"; break; }
      if (loaded || added) { quiet = 0; continue; }
      if (++quiet >= idleTries) break;
    }
  }

  function filtered(since) {
    const sinceMs = since ? Date.parse(since) : null;
    const all = [...state.messages.values()];
    return sinceMs ? all.filter((m) => Date.parse(m.timestamp) >= sinceMs) : all;
  }

  // ---- Forum channels -------------------------------------------------------
  const forum = {
    key: null, // guild/forum channel the posts belong to
    info: null,
    posts: new Map(), // thread id -> card data
    threads: new Map(), // thread id -> { messages: [], reachedStart, stopReason }
    running: false,
    phase: null, // "posts" | "threads"
    done: 0,
    total: 0,
    current: null,
  };

  function collectPosts() {
    const info = DLE.channelInfo(document, location);
    const key = `${info.guildId}/${location.pathname.split("/")[3] || info.channelId}`;
    if (key !== forum.key) {
      forum.key = key;
      forum.info = { ...info, channelId: location.pathname.split("/")[3] || info.channelId };
      forum.posts.clear();
      forum.threads.clear();
    }
    let added = 0;
    for (const card of DLE.cardElements(document)) {
      const p = DLE.parseCard(card, info.guildId);
      if (!forum.posts.has(p.id)) added++;
      forum.posts.set(p.id, p);
    }
    return added;
  }

  // Forum lists load more posts as you scroll down.
  async function scrollPosts(maxPosts) {
    let quiet = 0;
    collectPosts();
    while (!state.stopRequested) {
      const el = DLE.forumScroller(document);
      if (!el) break;
      el.scrollTop = el.scrollHeight;
      el.dispatchEvent(new Event("scroll"));
      nudge(el, true);
      await sleep(900);
      const added = collectPosts();
      if (maxPosts && forum.posts.size >= maxPosts) break;
      quiet = added ? 0 : quiet + 1;
      if (quiet >= 4) break;
    }
  }

  // Discord's router follows history changes, so this opens a post the way a click would.
  function openUrl(path) {
    history.pushState(history.state, "", path);
    window.dispatchEvent(new PopStateEvent("popstate", { state: history.state }));
  }

  async function forumExport(opts) {
    const { maxMessages = 0, maxPosts = 0, since = null, threads = true } = opts || {};
    const forumPath = location.pathname;
    forum.running = true;
    state.running = true;
    state.stopRequested = false;
    state.lastError = null;
    state.stopReason = null;
    try {
      forum.phase = "posts";
      await scrollPosts(maxPosts);
      let ids = [...forum.posts.keys()];
      if (maxPosts) ids = ids.slice(0, maxPosts);
      if (threads) {
        forum.phase = "threads";
        forum.total = ids.length;
        forum.done = 0;
        for (const id of ids) {
          if (state.stopRequested) break;
          forum.current = forum.posts.get(id).title;
          openUrl(`/channels/${forum.info.guildId}/${id}`);
          const opened = await waitFor(() => !!document.querySelector(`li[id^="chat-messages-${id}-"]`), 10000);
          if (opened) {
            await sleep(400);
            await scrollBack({ maxMessages, since, keepRunning: true, startId: id });
            const reason = state.stopReason;
            if (reason !== "limit") {
              await scrollForward({ maxMessages });
              if (state.stopReason !== "limit") state.stopReason = reason;
            }
            forum.threads.set(id, {
              messages: [...state.messages.values()],
              reachedStart: state.reachedStart,
              stopReason: state.stopReason,
            });
          } else {
            forum.threads.set(id, { messages: [], reachedStart: false, stopReason: "couldn't open" });
          }
          forum.done++;
        }
        openUrl(forumPath);
      }
      state.stopReason = state.stopRequested ? "stopped" : "forum done";
    } catch (e) {
      state.lastError = String(e.message || e);
      state.stopReason = "error";
    } finally {
      forum.running = false;
      forum.current = null;
      state.running = false;
    }
  }

  function forumDownload(format, since) {
    const posts = [...forum.posts.values()];
    if (!posts.length) return { ok: false, error: "No posts collected yet." };
    const sinceMs = since ? Date.parse(since) : null;
    const withThreads = posts.map((p) => {
      const t = forum.threads.get(p.id);
      let messages = t ? DLE.prepare(t.messages) : null;
      if (messages && sinceMs) messages = messages.filter((m) => Date.parse(m.timestamp) >= sinceMs);
      return { ...p, thread: t ? { complete: t.reachedStart, stopReason: t.stopReason, messages } : null };
    });
    const out = DLE.renderForum(format, forum.info, withThreads);
    return saveFile(out, forum.info, "forum");
  }

  function saveFile(out, info, kind) {
    const safe = (s) => String(s || "").replace(/[^\w\-]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 60);
    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-");
    const name = `discord_${safe(info.guildName) || info.guildId}_${safe(info.channelName) || info.channelId}${kind ? "_" + kind : ""}_${stamp}.${out.ext}`;
    const blob = new Blob([out.data], { type: `${out.mime};charset=utf-8` });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
    return { ok: true, file: name, count: out.count };
  }

  function download(format, since) {
    if (DLE.isForumView(document) && !document.querySelector('li[id^="chat-messages-"]')) return forumDownload(format, since);
    collect();
    const info = DLE.channelInfo(document, location);
    const messages = filtered(since);
    if (!messages.length) return { ok: false, error: "No messages collected yet." };
    const out = DLE.render(format, info, messages);
    return saveFile({ ...out, count: messages.length }, info, "");
  }



  function inForum() {
    return forum.running || (DLE.isForumView(document) && !document.querySelector('li[id^="chat-messages-"]'));
  }

  function status() {
    ensureChannel();
    const isForum = inForum();
    if (isForum && !forum.running) collectPosts();
    const info = isForum && forum.info ? forum.info : DLE.channelInfo(document, location);
    const oldest = oldestCollected();
    let threadMessages = 0;
    for (const t of forum.threads.values()) threadMessages += t.messages.length;
    return {
      forum: isForum
        ? { posts: forum.posts.size, threads: forum.threads.size, threadMessages, phase: forum.phase, done: forum.done, total: forum.total, current: forum.current }
        : null,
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

  // Page structure without any message text, so a broken layout can be diagnosed
  // without sharing anyone's messages.
  function layoutSkeleton() {
    const main = document.querySelector('main, [class*="chatContent"], [class*="chat_"]') || document.body;
    const walk = (el, depth) => {
      const node = { tag: el.tagName.toLowerCase() };
      if (el.id) node.id = el.id.replace(/\d{6,}/g, "#");
      const cls = typeof el.className === "string" ? el.className.split(/\s+/).map((c) => c.replace(/_[a-z0-9]{4,}$/i, "")).filter(Boolean) : [];
      if (cls.length) node.cls = cls.join(" ");
      for (const a of ["role", "data-list-id", "data-item-id", "data-list-item-id", "aria-label"]) {
        const v = el.getAttribute(a);
        if (v) node[a] = a === "aria-label" ? v.slice(0, 40) : v.replace(/\d{6,}/g, "#");
      }
      if (depth < 14 && el.children.length) node.kids = [...el.children].slice(0, 6).map((c) => walk(c, depth + 1));
      if (el.children.length > 6) node.more = el.children.length - 6;
      return node;
    };
    return { url: location.pathname.replace(/\d{6,}/g, "#"), version: chrome.runtime.getManifest().version, tree: walk(main, 0) };
  }

  // Keep catching messages while the user scrolls by hand too (debounced: Discord's page changes constantly).
  let pending = null;
  const observer = new MutationObserver(() => {
    if (state.running || pending) return;
    pending = setTimeout(() => {
      pending = null;
      if (state.running) return;
      if (inForum()) collectPosts();
      else collect();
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
      forum.posts.clear();
      forum.threads.clear();
      forum.phase = null;
      return status();
    },
    forumStart: (msg) => {
      if (!state.running) forumExport(msg);
      return status();
    },
    layout: () => saveFile({ ext: "json", mime: "application/json", data: JSON.stringify(layoutSkeleton(), null, 1), count: 0 }, DLE.channelInfo(document, location), "layout"),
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
