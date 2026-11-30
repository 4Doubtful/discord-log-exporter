// Renders a collected log as JSON, HTML, CSV or plain text.
(function (root) {
  "use strict";

  function sortById(messages) {
    return [...messages].sort((a, b) => {
      const x = BigInt(a.id), y = BigInt(b.id);
      return x < y ? -1 : x > y ? 1 : 0;
    });
  }

  function esc(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function fmtTime(iso) {
    if (!iso) return "";
    const d = new Date(iso);
    return isNaN(d) ? iso : d.toLocaleString();
  }

  function toJSON(info, messages) {
    return JSON.stringify(
      { exportedAt: new Date().toISOString(), channel: info, messageCount: messages.length, messages },
      null,
      2
    );
  }

  function toText(info, messages) {
    const lines = [
      `# ${info.guildName || ""} / ${info.channelName || info.channelId}`,
      `# ${info.url}`,
      `# exported ${new Date().toISOString()} - ${messages.length} messages`,
      "",
    ];
    for (const m of messages) {
      if (m.replyTo) lines.push(`    ┌ replying to ${m.replyTo.author}: ${m.replyTo.preview.slice(0, 80)}`);
      const head = `[${m.timestamp || ""}] ${m.author || "?"}${m.edited ? " (edited)" : ""}:`;
      lines.push(m.content ? `${head} ${m.content}` : head);
      for (const a of m.attachments) lines.push(`    📎 ${a.url}`);
      for (const e of m.embeds) lines.push(`    ▣ ${[e.title, e.description, e.url].filter(Boolean).join(" - ")}`);
      if (m.reactions.length) lines.push(`    ${m.reactions.map((r) => `${r.emoji} ${r.count}`).join("  ")}`);
    }
    return lines.join("\n") + "\n";
  }

  function csvCell(v) {
    const s = String(v == null ? "" : v);
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  }

  function toCSV(info, messages) {
    const header = ["id", "timestamp", "author", "content", "edited", "reply_to", "attachments", "embeds", "reactions"];
    const rows = messages.map((m) => [
      m.id,
      m.timestamp,
      m.author,
      m.content,
      m.edited,
      m.replyTo ? `${m.replyTo.author}: ${m.replyTo.preview}` : "",
      m.attachments.map((a) => a.url).join(" "),
      m.embeds.map((e) => e.title || e.url || "").join(" | "),
      m.reactions.map((r) => `${r.emoji}x${r.count}`).join(" "),
    ]);
    // BOM so Excel opens UTF-8 correctly
    return "\ufeff" + [header, ...rows].map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";
  }

  function msgHTML(m) {
    const reply = m.replyTo
      ? `<div class="reply">↱ <b>${esc(m.replyTo.author)}</b> ${esc(m.replyTo.preview.slice(0, 120))}</div>`
      : "";
    const atts = m.attachments
      .map((a) =>
        /\.(png|jpe?g|gif|webp)$/i.test(a.name)
          ? `<a href="${esc(a.url)}"><img src="${esc(a.url)}" alt="${esc(a.name)}"></a>`
          : `<a class="file" href="${esc(a.url)}">📎 ${esc(a.name)}</a>`
      )
      .join("");
    const embeds = m.embeds
      .map((e) => `<div class="embed">${e.title ? `<b>${esc(e.title)}</b>` : ""}${e.description ? `<p>${esc(e.description)}</p>` : ""}${e.url ? `<a href="${esc(e.url)}">${esc(e.url)}</a>` : ""}</div>`)
      .join("");
    const reacts = m.reactions.length
      ? `<div class="reacts">${m.reactions.map((r) => `<span>${esc(r.emoji)} ${r.count}</span>`).join("")}</div>`
      : "";
    return `<div class="msg${m.system ? " system" : ""}" id="m${esc(m.id)}">${reply}<div class="head"><span class="author">${esc(m.author || "?")}</span>${m.authorIsBot ? '<span class="bot">BOT</span>' : ""}<time datetime="${esc(m.timestamp)}">${esc(fmtTime(m.timestamp))}</time>${m.edited ? '<span class="edited">(edited)</span>' : ""}</div><div class="content">${esc(m.content)}</div>${atts}${embeds}${reacts}</div>`;
  }

  const CSS = `body{background:#313338;color:#dbdee1;font:15px/1.4 "gg sans","Segoe UI",system-ui,sans-serif;margin:0;padding:24px}
header{border-bottom:1px solid #3f4147;margin-bottom:16px;padding-bottom:12px}
header h1{font-size:20px;margin:0;color:#f2f3f5}header p{margin:4px 0 0;color:#949ba4;font-size:13px}
.msg{padding:6px 0;border-bottom:1px solid #2b2d31}.msg.system{color:#949ba4;font-style:italic}
.head{display:flex;gap:8px;align-items:baseline}.author{font-weight:600;color:#f2f3f5}
time{color:#949ba4;font-size:12px}.edited{color:#949ba4;font-size:11px}
.bot{background:#5865f2;color:#fff;font-size:10px;padding:0 4px;border-radius:3px}
.content{white-space:pre-wrap;word-wrap:break-word}.reply{color:#949ba4;font-size:13px}
img{max-width:400px;max-height:300px;border-radius:4px;margin-top:4px;display:block}
a{color:#00a8fc}.file{display:block;margin-top:4px}
.embed{border-left:4px solid #1e1f22;background:#2b2d31;padding:8px 12px;margin-top:4px;border-radius:4px;max-width:520px}
.embed p{margin:4px 0}.reacts span{display:inline-block;background:#2b2d31;border-radius:8px;padding:1px 6px;margin:4px 4px 0 0;font-size:13px}
.post{background:#2b2d31;border-radius:8px;padding:12px 16px;margin:0 0 16px}
.post h2{margin:4px 0;font-size:18px;color:#f2f3f5}.post h2 a{color:inherit;text-decoration:none}
.tag{display:inline-block;background:#1e1f22;border-radius:10px;padding:1px 8px;margin-right:4px;font-size:12px}
.meta{color:#949ba4;font-size:13px}.post details{margin-top:8px}.post summary{cursor:pointer;color:#00a8fc}
.toc li{margin:2px 0}`;

  function page(title, headerHTML, body) {
    return `<!doctype html>
<html><head><meta charset="utf-8"><title>${esc(title)}</title>
<style>
${CSS}
</style></head><body>
<header>${headerHTML}</header>
${body}
</body></html>
`;
  }

  function toHTML(info, messages) {
    return page(
      info.channelName || "Discord export",
      `<h1>${esc(info.guildName ? info.guildName + " / " : "")}${esc(info.channelName || info.channelId)}</h1>
<p>${messages.length} messages · exported ${esc(new Date().toLocaleString())} · <a href="${esc(info.url)}">open in Discord</a></p>`,
      messages.map(msgHTML).join("\n")
    );
  }

  // ---- forum exports: posts, each with its thread if it was collected ----
  function forumToJSON(info, posts) {
    return JSON.stringify({ exportedAt: new Date().toISOString(), forum: info, postCount: posts.length, posts }, null, 2);
  }

  function forumToHTML(info, posts) {
    const toc = `<ol class="toc">${posts.map((p) => `<li><a href="#p${esc(p.id)}">${esc(p.title || p.id)}</a></li>`).join("")}</ol>`;
    const body = posts
      .map((p) => {
        const t = p.thread;
        const thread = t
          ? `<details${t.messages.length <= 30 ? " open" : ""}><summary>${t.messages.length} messages${t.complete ? "" : " (may be incomplete: " + esc(t.stopReason || "") + ")"}</summary>${t.messages.map(msgHTML).join("\n")}</details>`
          : "";
        return `<section class="post" id="p${esc(p.id)}">${p.tags.map((g) => `<span class="tag">${esc(g)}</span>`).join("")}
<h2><a href="${esc(p.url)}">${esc(p.title || "(untitled)")}</a></h2>
<div class="meta">${esc(p.author || "")}${p.createdAt ? " · " + esc(fmtTime(p.createdAt)) : ""}${p.replies != null ? " · " + p.replies + " replies" : ""}${p.reactions.length ? " · " + p.reactions.map((r) => esc(r.emoji) + " " + r.count).join(" ") : ""}</div>
${!t && p.preview ? `<div class="content">${esc(p.preview)}</div>` : ""}${thread}</section>`;
      })
      .join("\n");
    return page(
      info.channelName || "Discord forum export",
      `<h1>${esc(info.guildName ? info.guildName + " / " : "")}${esc(info.channelName || info.channelId)}</h1>
<p>${posts.length} posts · exported ${esc(new Date().toLocaleString())} · <a href="${esc(info.url)}">open in Discord</a></p>`,
      toc + body
    );
  }

  function forumToCSV(info, posts) {
    const header = ["post_id", "post_title", "post_tags", "post_author", "message_id", "timestamp", "author", "content", "attachments", "reactions"];
    const rows = [];
    for (const p of posts) {
      const base = [p.id, p.title, p.tags.join("; "), p.author];
      const msgs = p.thread ? p.thread.messages : [];
      if (!msgs.length) rows.push([...base, "", p.createdAt, p.author, p.preview, "", p.reactions.map((r) => `${r.emoji}x${r.count}`).join(" ")]);
      for (const m of msgs)
        rows.push([...base, m.id, m.timestamp, m.author, m.content, m.attachments.map((a) => a.url).join(" "), m.reactions.map((r) => `${r.emoji}x${r.count}`).join(" ")]);
    }
    return "\ufeff" + [header, ...rows].map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";
  }

  function forumToText(info, posts) {
    const out = [`# ${info.guildName || ""} / ${info.channelName || info.channelId} (forum)`, `# ${posts.length} posts, exported ${new Date().toISOString()}`, ""];
    for (const p of posts) {
      out.push("=".repeat(70), `${p.title || "(untitled)"}${p.tags.length ? "  [" + p.tags.join(", ") + "]" : ""}`, `by ${p.author || "?"} · ${p.createdAt || ""} · ${p.url}`, "-".repeat(70));
      if (p.thread) out.push(toText(info, p.thread.messages).split("\n").slice(4).join("\n").trimEnd());
      else if (p.preview) out.push(p.preview);
      out.push("");
    }
    return out.join("\n") + "\n";
  }

  const FORMATS = {
    json: { ext: "json", mime: "application/json", render: toJSON },
    html: { ext: "html", mime: "text/html", render: toHTML },
    csv: { ext: "csv", mime: "text/csv", render: toCSV },
    txt: { ext: "txt", mime: "text/plain", render: toText },
  };

  // Discord omits the name on follow-up messages from the same person. If the
  // header row was unloaded before we saw it, take the author from the previous message.
  function fillAuthors(sorted) {
    let prev = null;
    return sorted.map((m) => {
      if (!m.author && prev && !m.system) {
        m = { ...m, author: prev.author, authorAvatar: prev.authorAvatar, authorIsBot: prev.authorIsBot };
      }
      if (m.author) prev = m;
      return m;
    });
  }

  function render(format, info, messages) {
    const f = FORMATS[format] || FORMATS.json;
    return { ...f, data: f.render(info, fillAuthors(sortById(messages))) };
  }

  const FORUM_FORMATS = {
    json: forumToJSON,
    html: forumToHTML,
    csv: forumToCSV,
    txt: forumToText,
  };

  const prepare = (messages) => fillAuthors(sortById(messages));

  function renderForum(format, info, posts) {
    const f = FORMATS[format] || FORMATS.json;
    const r = FORUM_FORMATS[format] || forumToJSON;
    return { ...f, data: r(info, posts), count: posts.length };
  }

  root.DLE = Object.assign(root.DLE || {}, { render, renderForum, prepare, sortById, FORMATS });
})(typeof window !== "undefined" ? window : globalThis);
