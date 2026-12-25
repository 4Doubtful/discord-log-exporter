// End-to-end test: loads the real extension in Chromium, serves the mock Discord
// page at a discord.com URL, drives the content script through the extension's
// own messaging, and checks every export format.
// Run: npm install && npx playwright install chromium && npm test
import { chromium } from "playwright";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import crypto from "node:crypto";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const mock = fs.readFileSync(path.join(root, "test/mock-discord.html"), "utf8");
const userDir = fs.mkdtempSync(path.join(os.tmpdir(), "dle-"));
const outDir = fs.mkdtempSync(path.join(os.tmpdir(), "dle-out-"));

const ctx = await chromium.launchPersistentContext(userDir, {
  headless: false,
  executablePath: process.env.CHROME_PATH || undefined,
  acceptDownloads: true,
  args: [`--disable-extensions-except=${root}`, `--load-extension=${root}`],
});
let failed = false;
try {
  await ctx.route("https://discord.com/**", (r) =>
    r.request().resourceType() === "document"
      ? r.fulfill({ status: 200, contentType: "text/html", body: mock })
      : r.fulfill({ status: 404, body: "" })
  );
  await ctx.route("https://cdn.discordapp.com/**", (r) => r.fulfill({ status: 404, body: "" }));
  await ctx.route("https://media.discordapp.net/**", (r) => r.fulfill({ status: 404, body: "" }));

  const page = await ctx.newPage();
  await page.goto("https://discord.com/channels/111111111111111111/222222222222222222");
  await page.waitForTimeout(1500);

  // Unpacked extension id = first 32 hex chars of sha256(path), mapped 0-f -> a-p.
  const extId = crypto.createHash("sha256").update(root).digest("hex").slice(0, 32)
    .replace(/./g, (c) => String.fromCharCode(97 + parseInt(c, 16)));
  const ext = await ctx.newPage();
  await ext.goto(`chrome-extension://${extId}/src/popup.html`);

  const call = (msg) =>
    ext.evaluate(async (msg) => {
      const tabs = await chrome.tabs.query({});
      for (const t of tabs) {
        try {
          const r = await chrome.tabs.sendMessage(t.id, msg);
          if (r) return r;
        } catch (_) {}
      }
      return null;
    }, msg);

  let s = await call({ type: "collect" });
  console.log("visible:", s.count, s.channel);
  assert.equal(s.count, 50, "collects the 50 rendered messages");
  assert.equal(s.channel.channelName, "# 🔮 | general");
  assert.equal(s.channel.guildName, "Test Server");

  await page.bringToFront();
  await call({ type: "start" });
  for (let i = 0; i < 60; i++) {
    await page.waitForTimeout(500);
    s = await call({ type: "status" });
    if (!s.running) break;
  }
  console.log("after scroll-back:", s.count, "reachedStart:", s.reachedStart, "error:", s.error);
  assert.equal(s.error, null);
  assert.equal(s.count, 300, "collects all 300 across virtualised pages");
  assert.equal(s.reachedStart, true);
  assert.equal(s.stopReason, "start");

  const files = {};
  for (const format of ["json", "html", "csv", "txt"]) {
    const [dl] = await Promise.all([page.waitForEvent("download"), call({ type: "download", format })]);
    const p = path.join(outDir, dl.suggestedFilename());
    await dl.saveAs(p);
    files[format] = fs.readFileSync(p, "utf8");
    console.log("saved", dl.suggestedFilename(), files[format].length, "bytes");
  }

  const j = JSON.parse(files.json);
  const m = j.messages;
  assert.equal(m.length, 300);
  assert.ok(m.every((x, i) => i === 0 || BigInt(x.id) > BigInt(m[i - 1].id)), "sorted oldest first");
  assert.ok(m.every((x) => x.author), "every message has an author (grouped ones inherit)");
  const people = ["Ruth", "Sam", "Lexi"];
  assert.ok(m.every((x, i) => x.author === people[Math.floor(i / 3) % 3]), "authors right, incl. groups split across pages");
  assert.equal(m[1].author, "Ruth");
  assert.equal(m[4].author, "Sam");
  assert.equal(m[3].authorIsBot, true);
  assert.equal(m[5].content, 'message 5 with emoji :wave: and "quotes", commas');
  assert.equal(m[6].edited, true);
  assert.equal(m[6].content, "message 6");
  assert.equal(m[7].content, "line one\nline two <script>");
  assert.equal(m[10].replyTo.author, "Sam");
  assert.equal(m[10].replyTo.preview, "message 8, the one being replied to");
  assert.equal(m[10].content, "message 10");
  const signed = "https://cdn.discordapp.com/attachments/1/2/photo%20one.png?ex=6a1b&is=6a1a&hm=deadbeef";
  assert.deepEqual(m[20].attachments, [{ url: signed, name: "photo one.png" }], "keeps the link signature, one entry per file");
  assert.deepEqual(m[22].attachments, [{ url: "https://media.discordapp.net/attachments/1/3/thumb.png?ex=6a1b&is=6a1a&hm=cafe", name: "thumb.png" }], "drops thumbnail sizing");
  assert.ok(files.html.includes(`<img src="${signed.replace(/&/g, "&amp;")}" alt="photo one.png">`), "HTML shows the signed picture");
  assert.ok(files.csv.includes(signed) && files.txt.includes(signed), "CSV and text keep the signature");
  assert.equal(m[20].embeds[0].title, "Example title");
  assert.equal(m[20].embeds[0].url, "https://example.com/x");
  assert.deepEqual(m[21].reactions, [{ emoji: "👍", count: 3 }, { emoji: "😂", count: 1 }]);
  assert.equal(m[0].timestamp, "2026-01-01T00:00:00.000Z");

  assert.ok(files.html.includes("&lt;script&gt;") && !files.html.includes("line two <script>"), "HTML escapes content");
  assert.ok(files.csv.startsWith("\ufeffid,timestamp,author"), "CSV header + BOM");
  assert.ok(files.csv.includes('"message 5 with emoji :wave: and ""quotes"", commas"'), "CSV quoting");
  assert.ok(files.txt.includes("Ruth: message 0"), "text format");

  // "since" filter
  const [dl] = await Promise.all([page.waitForEvent("download"), call({ type: "download", format: "json", since: "2026-01-01T04:00:00Z" })]);
  const p = path.join(outDir, "since.json");
  await dl.saveAs(p);
  assert.equal(JSON.parse(fs.readFileSync(p, "utf8")).messages.length, 60, "since filter keeps last 60 minutes");

  await ext.screenshot({ path: path.join(root, "test/popup.png") });
  console.log("ALL TESTS PASSED");
} catch (e) {
  failed = true;
  console.error("TEST FAILED:", e);
} finally {
  await ctx.close();
}
process.exit(failed ? 1 : 0);
