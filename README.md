# Discord Log Exporter

A small Chrome extension that saves a Discord channel or DM to a file: **HTML** that looks like Discord, **JSON** with everything, **CSV** for spreadsheets, or plain **text**.

It reads only the messages Discord is already showing you in the browser. It doesn't use your account token, doesn't call Discord's API, and doesn't send anything anywhere. Exports are saved straight to your Downloads folder.

## Install (unpacked)

1. Download this repo (**Code → Download ZIP**) and unzip it, or `git clone` it.
2. Open `chrome://extensions` and turn on **Developer mode** (top right).
3. Click **Load unpacked** and pick the folder that contains `manifest.json`.
4. Pin the extension so its icon is in the toolbar.

Works in Chrome, Edge, Brave and other Chromium browsers. It does **not** work in the Discord desktop app or on phones: use discord.com in a desktop browser.

## Use

1. Open the channel or DM on **discord.com**.
2. Click the extension icon.
3. Optional: pick **Stop after** (a message limit) or **Only since** (a date).
4. Click **Scroll back & collect**. Keep the tab open; it scrolls up and collects messages as Discord loads them, and stops at the start of the channel, at your limit, or if Discord stops loading.
5. Pick a format and click **Download**.

### Forum channels

Forum channels (the ones with a post list, like *#even-hub-projects*) show **Collect post list** and **Posts + all threads** instead:

- **Collect post list** scrolls the post list and saves each post's title, tags, author, preview, reply count and reactions.
- **Posts + all threads** does that, then opens every post in turn, collects its whole thread, and returns to the list. The **Stop after** limit applies per thread. Big forums take a while: roughly a second per short post, longer for long threads.

The download is one file with every post and its thread (HTML has a table of contents).

It also collects whatever you scroll past by hand, so for a short export you can just scroll and click **Download**. **Clear** starts over; switching channels starts over automatically.

## What gets saved

Per message: id, time, author (and bot flag), text (custom emoji as `:name:`), edited flag, the message it replies to, attachment links, embed title/description/link, and reactions with counts.

## Something broken?

Discord changes its page code from time to time. In the popup, click **Save page layout**: it saves the page's structure (tags and class names, no message text or names) so the selectors can be fixed.

## Limits

- **Only what you can see.** Channels you can't open, deleted messages and other people's DMs are never included.
- **Attachments are links**, not downloaded files. The links include Discord's signature so pictures open, but Discord expires them (usually within about a day). Open or save the pictures soon after exporting.
- **Very long histories take time.** Discord loads about 50 messages per scroll; tens of thousands of messages can take a long time and a lot of memory.
- **Discord changes its page layout sometimes.** If an update breaks the export, the selectors in `src/parse.js` need adjusting.
- **Respect other people.** Exports contain other people's messages; keep them private and follow Discord's Terms and the rules of the servers you are in.

## Development

```bash
npm install
npx playwright install chromium   # or set CHROME_PATH to an installed Chromium
npm test                          # needs a display; use xvfb-run on headless Linux
```

`test/e2e.mjs` loads the real extension in Chromium, serves `test/mock-discord.html` (a 300-message virtualised channel that mimics Discord's markup) at a discord.com URL, scrolls back through it, and checks every export format.

Files:

- `manifest.json`: Manifest V3, no extra permissions; the content script runs only on `discord.com/channels/*`
- `src/parse.js`: reads messages from the page
- `src/formats.js`: JSON / HTML / CSV / text output
- `src/forum.js`: reads forum post cards
- `src/content.js`: collecting, scroll-back, forum walk, download
- `src/popup.*`: the toolbar popup

## License

MIT
