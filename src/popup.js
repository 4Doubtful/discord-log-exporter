"use strict";
const $ = (id) => document.getElementById(id);
let tabId = null;
let timer = null;

function send(msg) {
  return new Promise((resolve) => {
    if (tabId == null) return resolve(null);
    chrome.tabs.sendMessage(tabId, msg, (res) => {
      if (chrome.runtime.lastError) return resolve(null);
      resolve(res);
    });
  });
}

function show(s) {
  if (!s) {
    $("channel").textContent = "Open a channel on discord.com, then reload the page if this stays empty.";
    ["start", "download", "clear"].forEach((id) => ($(id).disabled = true));
    return;
  }
  const c = s.channel || {};
  $("channel").textContent = [c.guildName, c.channelName ? c.channelName : c.channelId].filter(Boolean).join(" / ");
  $("count").textContent = (s.count || 0).toLocaleString();
  $("oldest").textContent = s.oldest
    ? `oldest: ${new Date(s.oldest).toLocaleString()}${s.reachedStart ? " (start of channel)" : ""}`
    : "";
  $("start").hidden = s.running;
  $("stop").hidden = !s.running;
  const reasons = {
    start: "Reached the start of the channel.",
    limit: "Reached your message limit.",
    date: "Reached your start date.",
    stopped: "Stopped.",
    "nothing more loaded": "Discord stopped loading older messages. Scroll up a little by hand and press Scroll back again.",
  };
  if (s.running) $("msg").textContent = `Scrolling back… (${s.scrolls} loads) keep this tab open.`;
  else if (s.error) $("msg").textContent = `Error: ${s.error}`;
  else if (s.stopReason) $("msg").textContent = reasons[s.stopReason] || s.stopReason;
  $("debug").textContent = s.debug
    ? `v${s.debug.version} · rows ${s.debug.rowsOnPage} · list ${s.debug.scrollerFound ? "found" : "NOT found"} · loads ${s.scrolls}${s.stopReason ? " · " + s.stopReason : ""}`
    : "";
  ["start", "download", "clear"].forEach((id) => ($(id).disabled = false));
}

async function refresh() {
  show(await send({ type: "status" }));
}

async function init() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  // No "tabs" permission, so URLs aren't visible: just ask the active tab; only our content script answers.
  if (tab) tabId = tab.id;
  show(await send({ type: "collect" }));
  timer = setInterval(refresh, 700);
}

$("start").onclick = async () => {
  $("msg").textContent = "Scrolling back… keep this tab open.";
  show(await send({ type: "start", maxMessages: Number($("limit").value), since: $("since").value || null }));
};
$("stop").onclick = async () => show(await send({ type: "stop" }));
$("clear").onclick = async () => {
  $("msg").textContent = "";
  show(await send({ type: "clear" }));
};
$("download").onclick = async () => {
  const res = await send({ type: "download", format: $("format").value, since: $("since").value || null });
  $("msg").textContent = !res ? "Couldn't reach the page." : res.ok ? `Saved ${res.count} messages → ${res.file}` : res.error;
};

window.addEventListener("unload", () => clearInterval(timer));
init();
