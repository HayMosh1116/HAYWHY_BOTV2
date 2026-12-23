// Shared in-memory media cache.
// WhatsApp media (especially view-once and deleted messages) can only be
// downloaded while the original message still carries a valid mediaKey and
// the CDN link is alive. Quoted copies have the key stripped ("Cannot derive
// from empty media key") and deleted messages lose their link. So we download
// the media once, as soon as the message arrives, and keep the bytes here.

const { downloadMediaMessage, downloadContentFromMessage } = require("prince-baileys");
const logger = require("prince-baileys/lib/Utils/logger").default.child({});
const viewOnceGridFs = require("./viewOnceGridFs");

const TTL_MS = 60 * 60 * 1000; // keep for 1 hour
const MAX_ITEM = 16 * 1024 * 1024; // skip files above 16 MB
const MAX_TOTAL = 150 * 1024 * 1024; // total memory cap
const DOWNLOAD_TIMEOUT_MS = 30 * 1000; // never leave recovery waiting forever
const PERSISTENT_LOAD_TIMEOUT_MS = 1500; // recovery must not wait on an unavailable database
const VIEW_ONCE_UNAVAILABLE = "⚠️ WhatsApp did not deliver this view-once media to the bot (web-class linked devices no longer receive view-once). Re-pair the bot as an Android device, then send a new view-once.";

const MEDIA_TYPES = ["imageMessage", "videoMessage", "audioMessage", "stickerMessage", "documentMessage"];

// Structured view-once tracing. Booleans/lengths/short ids only: never
// mediaKeys, numbers, JIDs or message content.
function vvDebug(event, fields = {}) {
    const parts = Object.entries(fields).map(([k, v]) => `${k}=${v}`);
    console.log(`[VV-DEBUG] ${event}${parts.length ? " " + parts.join(" ") : ""}`);
}
function shortId(id) { return id ? String(id).slice(0, 8) : "none"; }
function chatType(jid) {
    const j = String(jid || "");
    if (j.endsWith("@g.us")) return "group";
    if (j.endsWith("@lid")) return "lid-dm";
    if (j.endsWith("@s.whatsapp.net")) return "pn-dm";
    if (j.endsWith("@broadcast")) return "broadcast";
    return j ? "other" : "none";
}
function mediaKeyLen(media) {
    const k = media?.mediaKey;
    if (!k) return 0;
    return k.length ?? k.byteLength ?? (typeof k === "string" ? k.length : 0);
}

function isPlaceholderDecryptDetail(detail) {
    const text = String(detail ?? "").trim();
    return !text || /(absent from node|no matching sessions?|no sessions?|bad mac|could not decrypt|decrypt)/i.test(text);
}

const cache = new Map(); // id -> { buffer, type, media, ts }
const pending = new Map(); // id -> Promise (dedupe concurrent downloads)
const messageKeys = new Map(); // id -> original WhatsApp key used for resend recovery
let totalBytes = 0;

// Short notes about why a message could not be cached ("arrived without a media key",
// "download failed: ...") so a failed reveal can tell the owner the real reason.
const notes = new Map(); // id -> { text, ts }
function note(id, text) {
    if (!id) return;
    notes.set(id, { text, ts: Date.now() });
    if (notes.size > 500) notes.delete(notes.keys().next().value);
}
// Ask the primary phone to resend a message that arrived as an empty placeholder.
// Group requests retain participant; the response arrives as another messages.upsert.
const resendRequests = new Map();
function rememberMessageKey(id, key) {
    if (!id || !key?.remoteJid) return;
    const existing = messageKeys.get(id);
    if (existing && Date.now() - existing.ts <= TTL_MS) return;
    messageKeys.set(id, {
        key: {
            remoteJid: key.remoteJid,
            id,
            fromMe: Boolean(key.fromMe),
            ...(key.participant ? { participant: key.participant } : {}),
            ...(key.participantPn ? { participantPn: key.participantPn } : {}),
            ...(key.participantAlt ? { participantAlt: key.participantAlt } : {}),
            ...(key.remoteJidAlt ? { remoteJidAlt: key.remoteJidAlt } : {}),
        },
        ts: Date.now(),
    });
    if (messageKeys.size > 5000) messageKeys.delete(messageKeys.keys().next().value);
}
function getMessageKey(id) {
    const item = id && messageKeys.get(id);
    if (!item) return null;
    if (Date.now() - item.ts > TTL_MS) { messageKeys.delete(id); return null; }
    return item.key;
}
// The resend request is sent to the bot's OWN phone. prince-baileys sends it straight to the
// phone-number address with no repair, so if the stored session with your phone is missing (or
// lives under the LID address instead) it fails with "No sessions". Build that session first
// ONLY if it is missing: force-rebuilding it on every resend replaces the Signal ratchet, so
// phone messages already encrypted under the previous session fail with "Bad MAC", arrive as
// new placeholders, and trigger yet another rebuild + resend loop. A genuine "No sessions"
// send failure still force-rebuilds once via mayel/selfSession.js.
const SELF_SESSION_TIMEOUT_MS = 4000;
async function ensureSelfSession(Prince) {
    let timer;
    try {
        if (typeof Prince?.ensureOwnPhoneSession === "function") {
            const jids = [];
            const pn = Prince.user?.id?.split(":")[0].split("@")[0];
            const lid = Prince.user?.lid?.split(":")[0].split("@")[0];
            if (pn) jids.push(pn + "@s.whatsapp.net");
            if (lid) jids.push(lid + "@lid");
            await Prince.ensureOwnPhoneSession({ force: false, reason: "view-once resend", jids });
            return;
        }
        if (typeof Prince?.assertSessions !== "function") return;
        const id = Prince.user?.id;
        if (!id) return;
        const meJid = id.split(":")[0].split("@")[0] + "@s.whatsapp.net";
        await Promise.race([
            Prince.assertSessions([meJid], false),
            new Promise((_, reject) => {
                timer = setTimeout(() => reject(new Error("timed out")), SELF_SESSION_TIMEOUT_MS);
                timer.unref?.();
            }),
        ]);
        console.log("[VV] refreshed the encryption session with your own phone");
    } catch (error) {
        console.warn(`[VV] could not refresh the session with your own phone: ${error?.message || error}`);
    } finally {
        if (timer) clearTimeout(timer);
    }
}

// Every address form of the same message key: LID/PN participant and chat
// alternates, so the phone can match whichever form it stored.
function buildResendKeyVariants(originalKey, key) {
    const participants = [...new Set([
        originalKey.participant, originalKey.participantPn, originalKey.participantAlt,
        key.participant, key.participantPn, key.participantAlt,
    ].filter(Boolean))];
    const remotes = [...new Set([
        originalKey.remoteJid, originalKey.remoteJidAlt, key.remoteJid, key.remoteJidAlt,
    ].filter(Boolean))];
    const variants = [];
    const seen = new Set();
    for (const remoteJid of remotes) {
        for (const participant of participants.length ? participants : [undefined]) {
            const variant = {
                remoteJid, id: key.id, fromMe: Boolean(originalKey.fromMe),
                ...(participant ? { participant } : {}),
            };
            const sig = JSON.stringify(variant);
            if (!seen.has(sig)) { seen.add(sig); variants.push(variant); }
        }
    }
    return variants.slice(0, 8);
}

async function requestPlaceholderResend(Prince, key, options = {}) {
    if (typeof Prince?.requestPlaceholderResend !== 'function' || !key?.remoteJid || !key?.id) return { requested: false };
    rememberMessageKey(key.id, key);
    const originalKey = getMessageKey(key.id) || key;
    const requestKey = originalKey.remoteJid + '|' + key.id;
    if (options.force) resendRequests.delete(requestKey);
    if (resendRequests.has(requestKey)) return resendRequests.get(requestKey);
    const messageKey = {
        remoteJid: originalKey.remoteJid,
        id: key.id,
        fromMe: Boolean(originalKey.fromMe),
        ...(originalKey.participant ? { participant: originalKey.participant } : {}),
    };
    const request = Promise.resolve().then(async () => {
        await ensureSelfSession(Prince);
        // Baileys' requestPlaceholderResend dedupes by id alone (a stale earlier
        // request silently blocks a fresh one), waits 5s, and sends ONE key.
        // In LID chats that key's participant/remoteJid may be the LID form the
        // phone does not store, so it never answers. Send the PDO ourselves
        // with every address variant of the same message in one request.
        if (typeof Prince.sendPeerDataOperationMessage === "function") {
            const variants = buildResendKeyVariants(originalKey, key);
            const requestId = await Prince.sendPeerDataOperationMessage({
                placeholderMessageResendRequest: variants.map((messageKey) => ({ messageKey })),
                peerDataOperationRequestType: 4, // PLACEHOLDER_MESSAGE_RESEND
            });
            console.log(`[VV] placeholder resend PDO sent for ${key.id} (${variants.length} key variant(s))`);
            vvDebug("pdo-sent", { id: shortId(key.id), variants: variants.length, chat: chatType(originalKey.remoteJid), fromMe: Boolean(originalKey.fromMe), hasParticipant: Boolean(originalKey.participant), participantType: chatType(originalKey.participant) });
            return requestId;
        }
        return Prince.requestPlaceholderResend(messageKey);
    })
        .then((requestId) => requestId === undefined
            ? ({ requested: false, alreadyPending: true })
            : ({ requested: true, requestId }))
        .catch((error) => ({ requested: false, error }));
    resendRequests.set(requestKey, request);
    request.finally(() => { const timer = setTimeout(() => resendRequests.delete(requestKey), 90000); timer.unref?.(); }).catch(() => {});
    return request;
}

function isResendPending(id) {
    if (!id) return false;
    for (const key of resendRequests.keys()) {
        if (key.endsWith("|" + id)) return true;
    }
    return false;
}

function getNote(id) {
    const n = id && notes.get(id);
    if (!n) return null;
    if (Date.now() - n.ts > TTL_MS) { notes.delete(id); return null; }
    return n.text;
}

function unwrapMessage(message) {
    let m = message || {};
    let viewOnce = false;
    for (let i = 0; i < 6; i++) {
        if (m.viewOnceMessage || m.viewOnceMessageV2 || m.viewOnceMessageV2Extension) viewOnce = true;
        const inner =
            m.ephemeralMessage?.message ||
            m.viewOnceMessage?.message ||
            m.viewOnceMessageV2?.message ||
            m.viewOnceMessageV2Extension?.message ||
            m.documentWithCaptionMessage?.message ||
            m.deviceSentMessage?.message ||
            m.futureProofMessage?.message ||
            m.associatedChildMessage?.message ||
            m.groupMentionedMessage?.message ||
            m.botInvokeMessage?.message ||
            m.editedMessage?.message ||
            m.protocolMessage?.editedMessage;
        if (!inner) break;
        m = inner;
    }
    const type = MEDIA_TYPES.find((t) => m[t]);
    if (type && m[type]?.viewOnce) viewOnce = true;
    return { message: m, type: type || null, media: type ? m[type] : null, viewOnce };
}

// Finds the contextInfo (quote/reply data) of a message, whatever wrapper
// (ephemeral, device-sent, view-once...) or content type it uses. WhatsApp
// has shipped several shapes for the same reply, so do not assume that
// contextInfo is a direct child of the first unwrapped message object.
function getContextInfo(message) {
    const root = message?.message || message || {};
    const seen = new Set();
    const visit = (value, depth) => {
        if (!value || typeof value !== "object" || depth > 8 || seen.has(value)) return null;
        seen.add(value);
        if (value.contextInfo?.stanzaId) return value.contextInfo;
        for (const child of Object.values(value)) {
            const found = visit(child, depth + 1);
            if (found) return found;
        }
        return null;
    };
    const withStanza = visit(root, 0);
    if (withStanza) return withStanza;
    // Fallback: any contextInfo (some shapes carry no stanzaId).
    const seen2 = new Set();
    const visitAny = (value, depth) => {
        if (!value || typeof value !== "object" || depth > 8 || seen2.has(value)) return null;
        seen2.add(value);
        if (value.contextInfo && typeof value.contextInfo === "object") return value.contextInfo;
        for (const child of Object.values(value)) {
            const found = visitAny(child, depth + 1);
            if (found) return found;
        }
        return null;
    };
    return visitAny(root, 0);
}

// Plain text of a message (conversation / extended text / captions), unwrapped.
function getText(message) {
    const { message: m } = unwrapMessage(message);
    return String(
        m?.conversation || m?.extendedTextMessage?.text ||
        m?.imageMessage?.caption || m?.videoMessage?.caption || "",
    );
}

function hasMediaKey(media) {
    const k = media?.mediaKey;
    if (!k) return false;
    if (typeof k === "string") return k.length > 0;
    return (k.length ?? k.byteLength ?? Object.keys(k).length) > 0;
}

function evict() {
    const now = Date.now();
    for (const [id, v] of cache) {
        if (now - v.ts > TTL_MS || totalBytes > MAX_TOTAL) {
            cache.delete(id);
            totalBytes -= v.buffer.length;
        } else if (totalBytes <= MAX_TOTAL) {
            break; // Map keeps insertion order: the rest are newer
        }
    }
}

function get(id) {
    const v = id && cache.get(id);
    if (!v) return null;
    if (Date.now() - v.ts > TTL_MS) {
        cache.delete(id);
        totalBytes -= v.buffer.length;
        return null;
    }
    return v;
}

function remember(id, entry) {
    const previous = cache.get(id);
    if (previous) totalBytes -= previous.buffer.length;
    cache.set(id, entry);
    totalBytes += entry.buffer.length;
    evict();
    return entry;
}

/**
 * Downloads and caches the media of a message (if any). Safe to call many
 * times: repeated or concurrent calls for the same id reuse the result.
 * Resolves to the cache entry or null. Never throws.
 */
function prefetch(Prince, ms, options = {}) {
    try {
        const id = ms?.key?.id;
        if (!id || !ms.message) return Promise.resolve(null);
        const existing = get(id);
        if (existing) { vvDebug("cache-hit", { id: shortId(id), type: existing.type, bytes: existing.buffer?.length || 0 }); return Promise.resolve(existing); }
        if (pending.has(id)) return pending.get(id);

        const { type, media, viewOnce } = unwrapMessage(ms.message);
        if (viewOnce || type) vvDebug("incoming-media", { id: shortId(id), chat: chatType(ms.key?.remoteJid), fromMe: Boolean(ms.key?.fromMe), type: type || "none", viewOnce, hasMediaKey: hasMediaKey(media), mediaKeyLen: mediaKeyLen(media), hasUrl: Boolean(media?.url), hasDirectPath: Boolean(media?.directPath), fileLength: Number(media?.fileLength || 0), resendPending: isResendPending(id) });
        if (!type || !hasMediaKey(media)) {
            if (type) note(id, "the message reached the bot without its media key (WhatsApp stripped it)");
            return Promise.resolve(null);
        }
        const size = Number(media.fileLength || 0);
        if (size && size > MAX_ITEM) {
            note(id, `the file is larger than ${MAX_ITEM / (1024 * 1024)} MB`);
            return Promise.resolve(null);
        }

        const fullMessage = { key: ms.key, message: { [type]: media } };
        const download = (async () => {
            // Expired CDN link: ask WhatsApp to re-upload before downloading.
            if (!media.url && !media.directPath && typeof Prince?.updateMediaMessage === "function") {
                try { await Prince.updateMediaMessage(fullMessage); } catch (_) {}
            }
            try {
                const buffer = await downloadMediaMessage(
                    fullMessage, "buffer", {},
                    { logger, reuploadRequest: Prince.updateMediaMessage },
                );
                if (Buffer.isBuffer(buffer) && buffer.length) return buffer;
                throw new Error("downloadMediaMessage returned an empty buffer");
            } catch (firstError) {
                // Stream fallback: decrypt directly from the media object.
                if (typeof downloadContentFromMessage !== "function") throw firstError;
                const kind = { imageMessage: "image", videoMessage: "video", audioMessage: "audio", stickerMessage: "sticker", documentMessage: "document" }[type];
                const stream = await downloadContentFromMessage(media, kind);
                const chunks = [];
                for await (const chunk of stream) chunks.push(Buffer.from(chunk));
                const buffer = Buffer.concat(chunks);
                if (!buffer.length) throw firstError;
                return buffer;
            }
        })();
        let timer;
        const timeout = new Promise((_, reject) => {
            timer = setTimeout(() => {
                const err = new Error(`media download timed out after ${DOWNLOAD_TIMEOUT_MS / 1000}s`);
                err.code = "media_download_timeout";
                reject(err);
            }, DOWNLOAD_TIMEOUT_MS);
            timer.unref?.();
        });
        const p = Promise.race([download, timeout])
            .finally(() => clearTimeout(timer))
            .then((buffer) => {
                if (!Buffer.isBuffer(buffer) || !buffer.length || buffer.length > MAX_ITEM) return null;
                const entry = { buffer, type, media, ts: Date.now() };
                notes.delete(id);
                remember(id, entry);
                vvDebug("cache-store", { id: shortId(id), type, viewOnce, bytes: buffer.length });
                if (viewOnce || options.persistViewOnce) {
                    viewOnceGridFs.save(id, entry).catch((error) => {
                        console.warn(`[VIEW-ONCE] GridFS save failed for ${id}: ${error.message}`);
                    });
                }
                return entry;
            })
            .catch((e) => {
                vvDebug("download-failed", { id: shortId(id), type, viewOnce, error: String(e.message || e).slice(0, 80).replace(/\s+/g, "_") });
                console.error("Media prefetch failed:", e.message);
                note(id, `the download failed (${e.message})`);
                return null;
            })
            .finally(() => pending.delete(id));
        pending.set(id, p);
        return p;
    } catch (e) {
        return Promise.resolve(null);
    }
}

/** Waits for an in-flight download, or returns the cached entry. */
async function getOrWait(id) {
    if (pending.has(id)) await pending.get(id);
    const cached = get(id);
    vvDebug(cached ? "cache-hit" : "cache-miss", { id: shortId(id), source: "getOrWait" });
    if (cached) return cached;
    try {
        let timer;
        const stored = await Promise.race([
            viewOnceGridFs.load(id),
            new Promise((resolve) => {
                timer = setTimeout(() => resolve(null), PERSISTENT_LOAD_TIMEOUT_MS);
                timer.unref?.();
            }),
        ]);
        if (timer) clearTimeout(timer);
        if (stored) { vvDebug("cache-hit", { id: shortId(id), source: "gridfs" }); return remember(id, stored); }
    } catch (error) {
        console.warn(`[VIEW-ONCE] GridFS load failed for ${id}: ${error.message}`);
    }
    return null;
}

/** Wait briefly for a placeholder-resend response to arrive as a new upsert. */
async function waitFor(id, timeoutMs = 8000) {
    vvDebug("wait-start", { id: shortId(id), timeoutMs, cached: Boolean(get(id)), pending: pending.has(id) });
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
        const entry = get(id);
        if (entry) return entry;
        if (pending.has(id)) {
            await Promise.race([
                pending.get(id).catch(() => null),
                new Promise((resolve) => setTimeout(resolve, 250)),
            ]);
        } else {
            await new Promise((resolve) => setTimeout(resolve, 250));
        }
    }
    const waited = await getOrWait(id);
    vvDebug("wait-end", { id: shortId(id), found: Boolean(waited) });
    return waited;
}

/** Builds a sendMessage payload from a cached entry. */
function toSendContent(entry, caption) {
    const { buffer, type, media } = entry;
    const cap = caption !== undefined ? caption : media.caption || "";
    const mimetype = media.mimetype;
    switch (type) {
        case "imageMessage": return { image: buffer, caption: cap, mimetype: mimetype || "image/jpeg" };
        case "videoMessage": return { video: buffer, caption: cap, mimetype: mimetype || "video/mp4", gifPlayback: !!media.gifPlayback };
        case "audioMessage": return { audio: buffer, mimetype: mimetype || "audio/mp4", ptt: !!media.ptt };
        case "stickerMessage": return { sticker: buffer };
        default: return { document: buffer, mimetype: mimetype || "application/octet-stream", fileName: media.fileName || "file", caption: cap };
    }
}

module.exports = { vvDebug, shortId, chatType, mediaKeyLen, buildResendKeyVariants, prefetch, get, getOrWait, waitFor, requestPlaceholderResend, isResendPending, rememberMessageKey, getMessageKey, unwrapMessage, getContextInfo, getText, hasMediaKey, toSendContent, note, getNote, isPlaceholderDecryptDetail, VIEW_ONCE_UNAVAILABLE };
