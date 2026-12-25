// Turns Discord's rendered message list into plain objects.
// Only reads what is already on the page; nothing is fetched.
(function (root) {
  "use strict";

  const DISCORD_EPOCH = 1420070400000n;

  function snowflakeToIso(id) {
    try {
      return new Date(Number((BigInt(id) >> 22n) + DISCORD_EPOCH)).toISOString();
    } catch (_) {
      return null;
    }
  }

  // li ids look like "chat-messages-<channelId>-<messageId>"
  function idsFromRow(li) {
    const m = /^chat-messages-(\d+)-(\d+)$/.exec(li.id || "");
    return m ? { channelId: m[1], messageId: m[2] } : null;
  }

  function text(el) {
    return el ? el.innerText.replace(/\u200b/g, "").trim() : "";
  }

  // Message text with emoji images turned back into :name: and mentions kept as text.
  function contentText(el) {
    if (!el) return "";
    const clone = el.cloneNode(true);
    clone.querySelectorAll("img").forEach((img) => {
      const alt = img.getAttribute("alt") || img.getAttribute("aria-label") || "";
      img.replaceWith(document.createTextNode(alt));
    });
    // "(edited)" marker lives inside the content block
    clone.querySelectorAll('[class*="edited"], time').forEach((n) => n.remove());
    return (clone.innerText !== undefined ? clone.innerText : clone.textContent)
      .replace(/\u200b/g, "")
      .trim();
  }

  // Discord signs attachment links (ex = expiry, is = issued, hm = signature) and
  // answers 404 without them. Keep those, drop thumbnail sizing (width, format...).
  function attachmentUrl(raw) {
    let u;
    try {
      u = new URL(raw, "https://discord.com");
    } catch (_) {
      return null;
    }
    const keep = ["ex", "is", "hm"].filter((k) => u.searchParams.has(k)).map((k) => `${k}=${encodeURIComponent(u.searchParams.get(k))}`);
    return u.origin + u.pathname + (keep.length ? `?${keep.join("&")}` : "");
  }

  function parseRow(li, previousAuthor) {
    const ids = idsFromRow(li);
    if (!ids) return null;
    const { channelId, messageId } = ids;

    const usernameEl =
      li.querySelector(`#message-username-${messageId} [class*="username"]`) ||
      li.querySelector(`[id^="message-username-"] [class*="username"]`) ||
      li.querySelector(`[id^="message-username-"]`);
    const avatarEl = li.querySelector('img[class*="avatar"]');

    let author = previousAuthor || null;
    if (usernameEl) {
      author = {
        name: text(usernameEl),
        avatar: avatarEl ? avatarEl.src : null,
        bot: !!li.querySelector('[class*="botTag"]'),
      };
    }

    const timeEl =
      li.querySelector(`#message-timestamp-${messageId}`) ||
      li.querySelector('[id^="message-timestamp-"]') ||
      li.querySelector("time[datetime]");
    const timestamp = (timeEl && timeEl.getAttribute("datetime")) || snowflakeToIso(messageId);

    // The reply preview also contains a message-content element, so scope to this message's id.
    const contentEl = li.querySelector(`#message-content-${messageId}`);
    const editedEl = contentEl && contentEl.querySelector('[class*="edited"], time');

    let replyTo = null;
    const replyEl = li.querySelector('[id^="message-reply-context-"]');
    if (replyEl) {
      const rName = replyEl.querySelector('[class*="username"]');
      const rText = replyEl.querySelector('[id^="message-content-"], [class*="repliedTextContent"]');
      replyTo = { author: text(rName).replace(/^@/, ""), preview: contentText(rText) };
    }

    const accessories = li.querySelector(`#message-accessories-${messageId}`) || li;
    const attachments = [];
    const seen = new Set();
    accessories
      .querySelectorAll('a[href*="cdn.discordapp.com/attachments"], a[href*="media.discordapp.net/attachments"], img[src*="/attachments/"], video[src*="/attachments/"], source[src*="/attachments/"]')
      .forEach((n) => {
        const url = attachmentUrl(n.getAttribute("href") || n.getAttribute("src") || "");
        if (!url) return;
        // The full-size link and its thumbnail are the same file on two hosts; keep the first (full-size) one.
        const path = new URL(url).pathname;
        if (seen.has(path)) return;
        seen.add(path);
        attachments.push({ url, name: decodeURIComponent(path.split("/").pop()) });
      });

    const embeds = [];
    accessories.querySelectorAll('article[class*="embed"]').forEach((art) => {
      const title = art.querySelector('[class*="embedTitle"]');
      const desc = art.querySelector('[class*="embedDescription"]');
      const link = title && title.querySelector("a");
      embeds.push({
        title: text(title) || null,
        description: text(desc) || null,
        url: link ? link.href : null,
      });
    });

    const reactions = [];
    li.querySelectorAll('[class*="reactions"] [class*="reaction_"], [class*="reactions"] [class*="reaction "]').forEach((r) => {
      const emoji = r.querySelector("img");
      const count = r.querySelector('[class*="reactionCount"]');
      reactions.push({
        emoji: emoji ? emoji.getAttribute("alt") || "" : text(r),
        count: count ? parseInt(text(count), 10) || 1 : 1,
      });
    });

    const systemMessage = !!li.querySelector('[class*="systemMessage"]');

    return {
      id: messageId,
      channelId,
      timestamp,
      edited: !!editedEl,
      author: author ? author.name : null,
      authorAvatar: author ? author.avatar : null,
      authorIsBot: author ? author.bot : false,
      content: contentText(contentEl) || (systemMessage ? text(li) : ""),
      system: systemMessage,
      replyTo,
      attachments,
      embeds,
      reactions,
    };
  }

  // Parses every message row in document order; grouped messages inherit the last header's author.
  function parseVisible(doc) {
    const rows = doc.querySelectorAll('li[id^="chat-messages-"]');
    const out = [];
    let author = null;
    rows.forEach((li) => {
      const msg = parseRow(li, author);
      if (!msg) return;
      if (msg.author) author = { name: msg.author, avatar: msg.authorAvatar, bot: msg.authorIsBot };
      out.push(msg);
    });
    return out;
  }

  function channelInfo(doc, loc) {
    const m = /\/channels\/(@me|\d+)\/(\d+)/.exec(loc.pathname);
    const t = /\/threads\/(\d+)/.exec(loc.pathname); // forum post opened beside the post list
    if (m && t) m[2] = t[1];
    // Title is like "(3) Discord | #general | Server Name"; channel names can contain "|" themselves.
    const parts = doc.title
      .replace(/^\(\d+\)\s*/, "")
      .replace(/\s*-\s*Discord$/, "")
      .split("|")
      .map((s) => s.trim())
      .filter((s) => s && s !== "Discord");
    const isDM = m && m[1] === "@me";
    const guildName = isDM ? "Direct Messages" : parts.length > 1 ? parts[parts.length - 1] : null;
    const channelName = (isDM || parts.length < 2 ? parts : parts.slice(0, -1)).join(" | ") || null;
    return {
      guildId: m ? m[1] : null,
      channelId: m ? m[2] : null,
      channelName,
      guildName,
      url: loc.href,
    };
  }

  root.DLE = Object.assign(root.DLE || {}, { parseVisible, parseRow, channelInfo, snowflakeToIso });
})(typeof window !== "undefined" ? window : globalThis);
