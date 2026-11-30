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

  function toHTML(info, messages) {
    const body = messages
      .map((m) => {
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
      })
      .join("\n");
    return `<!doctype html>
<html><head><meta charset="utf-8"><title>${esc(info.channelName || "Discord export")}</title>
<style>
body{background:#313338;color:#dbdee1;font:15px/1.4 "gg sans","Segoe UI",system-ui,sans-serif;margin:0;padding:24px}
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
</style></head><body>
<header><h1>${esc(info.guildName ? info.guildName + " / " : "")}${esc(info.channelName || info.channelId)}</h1>
<p>${messages.length} messages · exported ${esc(new Date().toLocaleString())} · <a href="${esc(info.url)}">open in Discord</a></p></header>
${body}
</body></html>
`;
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

  root.DLE = Object.assign(root.DLE || {}, { render, sortById, FORMATS });
})(typeof window !== "undefined" ? window : globalThis);
