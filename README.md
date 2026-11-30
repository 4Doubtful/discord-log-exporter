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

It also collects whatever you scroll past by hand, so for a short export you can just scroll and click **Download**. **Clear** starts over; switching channels starts over automatically.

## What gets saved

Per message: id, time, author (and bot flag), text (custom emoji as `:name:`), edited flag, the message it replies to, attachment links, embed title/description/link, and reactions with counts.

## Limits

- **Only what you can see.** Channels you can't open, deleted messages and other people's DMs are never included.
- **Attachments are links**, not downloaded files. Discord's CDN links expire after a while, so save anything important separately.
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
- `src/content.js`: collecting, scroll-back, download
- `src/popup.*`: the toolbar popup

## License

MIT
