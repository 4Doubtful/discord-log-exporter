// Forum channels: reads the post cards (title, tags, author, preview, counts) and
// can open each post in turn so its whole thread gets collected.
(function (root) {
  "use strict";

  const SNOWFLAKE = /^\d{16,21}$/;

  function txt(el) {
    return el ? el.innerText.replace(/\u200b/g, "").trim() : "";
  }

  // Post cards carry the thread id in data-item-id (channel-list rows use data-list-item-id instead).
  function cardElements(doc) {
    return [...doc.querySelectorAll("[data-item-id]")].filter(
      (el) => SNOWFLAKE.test(el.getAttribute("data-item-id")) && !el.parentElement.closest("[data-item-id]")
    );
  }

  function parseCard(card, guildId) {
    const id = card.getAttribute("data-item-id");
    const q = (sel) => card.querySelector(sel);
    const titleEl = q('[class*="postTitleText"]') || q('[class*="title"] h3, h3, h2, [role="heading"]') || q('[class*="title"]');
    const authorEl = q('[class*="author"] [class*="username"]') || q('[class*="username"]') || q('[class*="author"]');
    const previewEl = q('[class*="messageContent"]') || q('[class*="message"] [class*="markup"]') || q('[class*="preview"]');
    const countEl = q('[class*="messageCount"]') || q('[class*="replyCount"]');
    const timeEl = q("time[datetime]");
    const tags = [...card.querySelectorAll('[class*="tag"]')]
      .map(txt)
      .filter((t, i, a) => t && t.length < 60 && a.indexOf(t) === i);
    const reactions = [];
    card.querySelectorAll('[class*="reaction"]').forEach((r) => {
      const img = r.querySelector("img");
      const n = parseInt(txt(r).replace(/[^\d]/g, ""), 10);
      if (img || n) reactions.push({ emoji: img ? img.getAttribute("alt") || "" : "", count: n || 1 });
    });
    const pinned = !!q('[class*="pinned"], [aria-label*="inned"]');
    let author = txt(authorEl).replace(/\s*:\s*$/, "");
    let preview = txt(previewEl);
    if (preview && author && preview.startsWith(author)) preview = preview.slice(author.length).replace(/^\s*:\s*/, "");
    return {
      id,
      title: txt(titleEl) || null,
      author: author || null,
      tags,
      preview: preview || null,
      replies: countEl ? parseInt(txt(countEl).replace(/[^\d]/g, ""), 10) || 0 : null,
      reactions,
      pinned,
      lastActivity: timeEl ? timeEl.getAttribute("datetime") : null,
      createdAt: root.DLE.snowflakeToIso(id),
      url: `${location.origin}/channels/${guildId}/${id}`,
      raw: txt(card), // everything the card shows, in case Discord's layout changes
    };
  }

  function forumScroller(doc) {
    const card = cardElements(doc)[0];
    let el = card;
    while (el && el !== doc.body) {
      const oy = getComputedStyle(el).overflowY;
      if ((oy === "auto" || oy === "scroll") && el.scrollHeight > el.clientHeight) return el;
      el = el.parentElement;
    }
    return null;
  }

  function isForumView(doc) {
    return cardElements(doc).length > 0;
  }

  root.DLE = Object.assign(root.DLE || {}, { cardElements, parseCard, forumScroller, isForumView });
})(typeof window !== "undefined" ? window : globalThis);
