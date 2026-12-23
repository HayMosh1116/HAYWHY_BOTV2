# vv / vv2 fix notes

## What was broken
1. **Original message never looked up.** The bot already stores every incoming
   message (`mayel/messageStore.js`, bound in `index.js`), but `.vv`/`.vv2`
   never used it. When the arrival-time download missed (bot restart, cache
   expired after 1h, download failed, placeholder), the only fallback was the
   quoted copy — and WhatsApp strips the mediaKey from quoted view-once
   messages, so reveal failed with "media unavailable".
2. **No stream download fallback.** `mediaCache.prefetch` only tried
   `downloadMediaMessage`. If that failed, nothing else was attempted.
3. **No re-upload for expired links.** Media with no `url`/`directPath` was
   downloaded as-is instead of asking WhatsApp to re-upload first
   (`updateMediaMessage`).
4. **Ordinary media was revealed.** The handler never checked the view-once
   flag, so replying `.vv` to a normal photo revealed it too (his own test
   `test/viewOnce.test.js` expected rejection — it was failing).
5. **Sticker/document view-once rejected** even though the cache supports them.
6. **Reply context could pick the wrong contextInfo** (first found in the
   tree, not necessarily the one carrying the quoted stanzaId).

## What changed (3 files)
- `index.js` — exposes `Prince.loadMessage(jid, id)` backed by the existing
  message store.
- `prince/owner.js` (`revealViewOnce`) — original-message lookup via
  `Prince.loadMessage` trying chat JID + LID/PN alternate (`remoteJidAlt`);
  ordinary-media rejection; sticker/document support; caption null-guard.
- `mayel/mediaCache.js` — `downloadContentFromMessage` stream fallback after
  `downloadMediaMessage`; `updateMediaMessage` re-upload when the CDN link is
  gone; `getContextInfo` prefers the contextInfo that has a `stanzaId`.

Behavior kept: `.vv` sends to chat + bot DM, `.vv2` DM only, owner-only
(`isSuperUser`), caption preserved, placeholder-resend recovery untouched.
All changed files pass `node --check`. Bot was not run here — test live.

## Test steps
1. Replace the 3 files (or unzip over your copy), restart the bot.
2. Someone sends a view-once photo → reply `.vv` → media in chat + your DM.
3. View-once video → reply `.vv2` → media only in your DM, group sees nothing.
4. View-once voice note → `.vv` → voice note re-sent as voice note.
5. Reply `.vv` to a NORMAL photo → "That media is not marked as View Once."
6. Restart bot, then `.vv` an older view-once still in the store → reveals
   via original-message lookup.

## Update 2026-12-23 — live test session
Tested live on a temporary host with his session. Findings + fixes:
- **Prefix was `T`** in cloud-restored settings, so `.ping`/`.vv` were never
  recognised. Deploy with env `PREFIX=.` (or change stored prefix).
- **OWNER_NUMBER was empty** — set env `OWNER_NUMBER=<bot number digits>`.
  Also `BOT_MODE=public` was set. Env must actually be exported to the
  process (no dotenv auto-load was observed; host env vars work).
- **Bad MAC loop fixed:** view-once placeholder resend force-rebuilt the
  own-phone Signal session every time, breaking in-flight messages.
  `mayel/mediaCache.js` now builds it only if missing (`force:false`).
- **Placeholder resend:** PDO now sent directly with all key variants
  (LID + PN participant, chat alternates), retry once, longer wait.
- **`[VV-DEBUG]` logs added** (booleans/lengths only, no keys/numbers):
  upsert-viewonce, cache hit/miss, reveal start, PDO sent, wait, success/fail.
  Healthy reveal shows `hasMediaKey=true` -> `cache-store` -> `reveal-success`.
- **Browser identity -> Android** `["Android","android_phone","13"]` in
  `index.js` for the next pairing.
- **Baileys swapped to V5's:** `prince-baileys: npm:keithbaileys@1.1.7`,
  old postinstall (gifted-baileys-only) removed. Bot connected, 287 commands.
- **Re-pair note:** on the old Safari/web-class session, view-once arrived as
  empty placeholders (`hasMediaKey=false`, phone never resent). If `.vv`
  still shows that after this update, re-pair a NEW session with this code,
  then test with a new view-once. Android pairing can be rejected on
  WhatsApp Business accounts.
- WA_AUTH_ENCRYPTION_KEY + Mongo persistence: keep the SAME key/URI on every
  host or encrypted auth restore fails. Login lease: only one copy at a time;
  stop the old copy before starting another (lease expires ~90s).

Deploy: unzip, `npm install`, set env SESSION_ID (or pair), PREFIX=.,
OWNER_NUMBER, WA_AUTH_ENCRYPTION_KEY, MONGODB_URI, start `node index.js`.
This zip contains NO session/creds/.env/node_modules.
