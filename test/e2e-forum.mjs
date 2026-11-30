// Forum test: post list that loads on scroll-down, then every post's thread
// (opened through Discord-style history routing), including a 120-message thread.
import { chromium } from "playwright";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import crypto from "node:crypto";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const mock = fs.readFileSync(path.join(root, "test/mock-forum.html"), "utf8");
const userDir = fs.mkdtempSync(path.join(os.tmpdir(), "dlef-"));
const outDir = fs.mkdtempSync(path.join(os.tmpdir(), "dlef-out-"));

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
  const page = await ctx.newPage();
  await page.goto("https://discord.com/channels/111111111111111111/333333333333333333");
  await page.waitForTimeout(1500);

  const extId = crypto.createHash("sha256").update(root).digest("hex").slice(0, 32)
    .replace(/./g, (c) => String.fromCharCode(97 + parseInt(c, 16)));
  const ext = await ctx.newPage();
  await ext.goto(`chrome-extension://${extId}/src/popup.html`);
  const call = (msg) =>
    ext.evaluate(async (msg) => {
      for (const t of await chrome.tabs.query({})) {
        try {
          const r = await chrome.tabs.sendMessage(t.id, msg);
          if (r) return r;
        } catch (_) {}
      }
      return null;
    }, msg);

  let s = await call({ type: "status" });
  console.log("forum view:", s.forum, s.channel.channelName, "/", s.channel.guildName);
  assert.ok(s.forum, "detects the forum view");
  assert.equal(s.forum.posts, 12, "sees the first 12 cards");
  assert.equal(s.channel.channelName, "🎁 | even-hub-projects");

  await page.bringToFront();
  await call({ type: "forumStart", threads: true });
  for (let i = 0; i < 1200; i++) {
    await page.waitForTimeout(500);
    s = await call({ type: "status" });
    if (i % 10 === 0) console.log(" ..", s.forum && `${s.forum.phase} ${s.forum.done}/${s.forum.total} msgs=${s.forum.threadMessages}`);
    if (!s.running) break;
  }
  console.log("done:", s.forum, s.stopReason, s.error);
  assert.equal(s.error, null);
  assert.equal(s.stopReason, "forum done");
  assert.equal(s.forum.posts, 30, "all 30 posts after scrolling the list");
  assert.equal(s.forum.threads, 30, "opened every thread");
  assert.ok(page.url().endsWith("/333333333333333333"), "returns to the forum list");

  const files = {};
  for (const format of ["json", "html", "csv", "txt"]) {
    const [dl] = await Promise.all([page.waitForEvent("download"), call({ type: "download", format })]);
    const p = path.join(outDir, dl.suggestedFilename());
    await dl.saveAs(p);
    files[format] = fs.readFileSync(p, "utf8");
    console.log("saved", dl.suggestedFilename(), files[format].length, "bytes");
  }
  const j = JSON.parse(files.json);
  assert.equal(j.posts.length, 30);
  for (const p of j.posts) {
    const k = Number(/Post (\d+)/.exec(p.title)[1]);
    const n = k === 0 ? 120 : (k * 7) % 23 + 1;
    assert.equal(p.thread.messages.length, n, `post ${k} thread has all ${n} messages`);
    assert.equal(p.thread.complete, true, `post ${k} complete`);
    assert.equal(p.thread.messages[0].id, p.id, "first message is the opening post");
    assert.equal(p.thread.messages[0].content, `Opening post of ${p.title}`);
    assert.deepEqual(p.tags, [k % 2 ? "demo" : "dev-questions"]);
    assert.equal(p.author, ["Nino", "David", "Yahya"][k % 3]);
    assert.equal(p.replies, n - 1);
    assert.equal(p.preview, `preview of ${p.title}`);
  }
  assert.ok(files.html.includes("Post 0: question") && files.html.includes("reply 119 in post 0"));
  assert.ok(files.csv.split("\r\n").length > 400);
  assert.ok(files.txt.includes("Opening post of Post 5: demo app"));

  const [dl] = await Promise.all([page.waitForEvent("download"), call({ type: "layout" })]);
  const lp = path.join(outDir, "layout.json");
  await dl.saveAs(lp);
  const layout = fs.readFileSync(lp, "utf8");
  assert.ok(!layout.includes("preview of"), "layout file contains no message text");
  console.log("ALL FORUM TESTS PASSED");
} catch (e) {
  failed = true;
  console.error("TEST FAILED:", e);
} finally {
  await ctx.close();
}
process.exit(failed ? 1 : 0);
