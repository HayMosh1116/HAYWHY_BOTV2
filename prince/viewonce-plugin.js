/**
 * .vv / .vv2 — implemented from viewonce-vv-vv2-fix.zip
 * .vv: resend to the same chat, quoting the command.
 * .vv2: send privately to the command sender's DM.
 */
"use strict";

const { gmd } = require("../mayel");
const { downloadMediaMessage, downloadContentFromMessage } = require("prince-baileys");

const ownerMg = "❌ This command is for the bot owner only.";
const VV_MEDIA_TYPES = {
    imageMessage: "image",
    videoMessage: "video",
    audioMessage: "audio",
    stickerMessage: "sticker",
    documentMessage: "document",
};

function vvUnwrap(message) {
    if (!message) return null;
    let current = message;
    let isViewOnce = false;
    let guard = 0;

    while (current && guard++ < 8) {
        const viewOnce = current.viewOnceMessage?.message
            || current.viewOnceMessageV2?.message
            || current.viewOnceMessageV2Extension?.message;
        if (viewOnce) {
            isViewOnce = true;
            current = viewOnce;
            continue;
        }
        const wrapped = current.ephemeralMessage?.message
            || current.documentWithCaptionMessage?.message;
        if (wrapped) {
            current = wrapped;
            continue;
        }
        break;
    }

    if (current?.lottieStickerMessage?.message) current = current.lottieStickerMessage.message;

    const ignored = new Set(["messageContextInfo", "senderKeyDistributionMessage", "protocolMessage"]);
    const innerType = Object.keys(current || {}).find((type) => !ignored.has(type));
    if (!innerType || !VV_MEDIA_TYPES[innerType]) return null;

    const mediaMsg = current[innerType];
    if (mediaMsg?.viewOnce) isViewOnce = true;
    return { inner: current, innerType, mediaMsg, isViewOnce, caption: mediaMsg?.caption || "" };
}

async function vvResolveMessage(conn, quoted) {
    const quotedKey = quoted?.fakeObj?.key || {};
    let original = null;
    let resolvedKey = quotedKey;
    let recoverySource = "quoted";

    if (quotedKey.remoteJid && quotedKey.id && typeof conn.loadMessage === "function") {
        for (const jid of [quotedKey.remoteJid, quotedKey.remoteJidAlt].filter(Boolean)) {
            try {
                const stored = await conn.loadMessage(jid, quotedKey.id);
                if (stored?.message) {
                    original = stored.message;
                    // Use the exact key paired with the stored ciphertext/media.
                    // Reconstructed quote keys can have the wrong fromMe/participant fields.
                    resolvedKey = stored.key || quotedKey;
                    recoverySource = "store";
                    break;
                }
            } catch (error) {
                console.warn("[vv] stored-message lookup failed:", error.message);
            }
        }
    }

    original ||= quoted?.fakeObj?.message;
    original ||= quoted?.type ? { [quoted.type]: quoted[quoted.type] } : null;
    const target = vvUnwrap(original);
    // Log only presence/type metadata; never print mediaKey or any encryption material.
    console.log(
        `[vv] recovery source=${recoverySource} supported=${Boolean(target)} type=${target?.innerType || "none"} mediaKey=${Boolean(target?.mediaMsg?.mediaKey)} url=${Boolean(target?.mediaMsg?.url)} directPath=${Boolean(target?.mediaMsg?.directPath)} exactMessageKey=${resolvedKey === quotedKey ? "quoted" : "stored"}`
    );
    return { target, key: resolvedKey };
}

async function vvDownload(conn, resolved) {
    const { target, key } = resolved;
    if (!target) return { error: "no supported media found" };

    const { innerType, mediaMsg } = target;
    const mediaType = VV_MEDIA_TYPES[innerType];
    const fullMessage = {
        key: {
            remoteJid: key.remoteJid,
            remoteJidAlt: key.remoteJidAlt,
            id: key.id,
            participant: key.participant || undefined,
            fromMe: Boolean(key.fromMe),
        },
        message: { [innerType]: mediaMsg },
    };

    if (!mediaMsg.url && !mediaMsg.directPath && mediaMsg.mediaKey
        && typeof conn.updateMediaMessage === "function") {
        try {
            await conn.updateMediaMessage(fullMessage);
        } catch (error) {
            console.warn("[vv] media re-upload failed:", error.message);
        }
    }

    let lastError = null;
    try {
        const buffer = await downloadMediaMessage(
            fullMessage,
            "buffer",
            {},
            { reuploadRequest: conn.updateMediaMessage, logger: console },
        );
        if (buffer?.length) return { buffer };
        lastError = "downloadMediaMessage returned an empty buffer";
    } catch (error) {
        lastError = "downloadMediaMessage: " + error.message;
    }

    try {
        const stream = await downloadContentFromMessage(mediaMsg, mediaType);
        const chunks = [];
        for await (const chunk of stream) chunks.push(chunk);
        const buffer = Buffer.concat(chunks);
        if (buffer.length) return { buffer };
        lastError += " | stream returned an empty buffer";
    } catch (error) {
        lastError += " | stream: " + error.message;
    }
    return { error: lastError || "media download failed" };
}

async function handleViewOnceCommand(conn, mek, context, privateResult, options = {}) {
    const { from, quoted, reply, isOwner, sender } = context;
    const {
        ownerOnly = true,
        allowNonViewOnce = false,
        destination: destinationOverride,
        suppressQuote = false,
        silentUnsupported = false,
    } = options;

    if (ownerOnly && !isOwner) return reply(ownerMg);
    if (!quoted) return silentUnsupported ? undefined : reply("Reply to a View Once image, video, audio, sticker, or document.");

    try {
        const resolved = await vvResolveMessage(conn, quoted);
        if (!resolved.target) return silentUnsupported ? undefined : reply("❌ No supported media found in the quoted message.");
        if (!allowNonViewOnce && !resolved.target.isViewOnce) {
            return reply('❌ This is not a "View Once" media message.');
        }

        const result = await vvDownload(conn, resolved);
        if (!result.buffer) {
            console.error("[vv] " + result.error);
            return reply("❌ Failed to retrieve view-once media.\n" + result.error);
        }

        const destination = destinationOverride || (privateResult ? (sender || from) : from);
        const sendOptions = privateResult || suppressQuote ? {} : { quoted: mek };
        const { innerType, mediaMsg, caption } = resolved.target;
        const payload = { caption };

        if (innerType === "imageMessage") payload.image = result.buffer;
        if (innerType === "videoMessage") {
            payload.video = result.buffer;
            payload.mimetype = mediaMsg.mimetype || "video/mp4";
        }
        if (innerType === "audioMessage") {
            payload.audio = result.buffer;
            payload.mimetype = mediaMsg.mimetype || "audio/mpeg";
            payload.ptt = Boolean(mediaMsg.ptt);
        }
        if (innerType === "stickerMessage") {
            payload.sticker = result.buffer;
            delete payload.caption;
        }
        if (innerType === "documentMessage") {
            payload.document = result.buffer;
            payload.fileName = mediaMsg.fileName || "view-once-document";
            payload.mimetype = mediaMsg.mimetype || "application/octet-stream";
        }

        await conn.sendMessage(destination, payload, sendOptions);
    } catch (error) {
        console.error("View Once Error:", error);
        return reply("❌ Error processing the View Once media: " + error.message);
    }
}

// Convert HAYWHY's existing command context into the plugin's documented V5 context.
function makeHaywhyContext(from, conText) {
    const mek = conText.mek || {};
    const seen = new Set();
    const findContextInfo = (value, depth = 0) => {
        if (!value || typeof value !== "object" || depth > 8 || seen.has(value)) return null;
        seen.add(value);
        if (value.contextInfo && typeof value.contextInfo === "object") return value.contextInfo;
        for (const child of Object.values(value)) {
            const found = findContextInfo(child, depth + 1);
            if (found) return found;
        }
        return null;
    };

    const info = findContextInfo(mek.message) || findContextInfo(conText.quotedMsg) || {};
    let quoted = null;
    if (info.quotedMessage) {
        quoted = {
            fakeObj: {
                key: {
                    remoteJid: from,
                    remoteJidAlt: info.remoteJidAlt || mek.key?.remoteJidAlt,
                    id: info.stanzaId,
                    participant: info.participant,
                    fromMe: false,
                },
                message: info.quotedMessage,
            },
        };
    } else if (conText.quoted?.fakeObj?.message) {
        quoted = conText.quoted;
    } else if (conText.quoted && typeof conText.quoted === "object") {
        const quotedType = Object.keys(conText.quoted).find((type) => VV_MEDIA_TYPES[type]);
        if (quotedType) {
            quoted = {
                fakeObj: {
                    key: {
                        remoteJid: from,
                        remoteJidAlt: mek.key?.remoteJidAlt,
                        id: info.stanzaId,
                        participant: info.participant,
                        fromMe: false,
                    },
                    message: { [quotedType]: conText.quoted[quotedType] },
                },
            };
        }
    }

    return {
        from,
        sender: conText.sender || mek.key?.participant || from,
        quoted,
        isOwner: Boolean(conText.isSuperUser),
        reply: conText.reply,
    };
}

gmd({
    pattern: "vv2",
    react: "👁️",
    aliases: ["getvv2", "viewonce2"],
    category: "owner",
    description: "Reveal View Once media privately to the command sender",
}, async (from, conn, conText) => {
    const context = makeHaywhyContext(from, conText);
    return handleViewOnceCommand(conn, conText.mek, context, true);
});

gmd({
    pattern: "vv",
    react: "👁️",
    aliases: ["getvv", "viewonce"],
    category: "owner",
    description: "Reveal View Once media in the same chat",
}, async (from, conn, conText) => {
    const context = makeHaywhyContext(from, conText);
    return handleViewOnceCommand(conn, conText.mek, context, false);
});

module.exports = { handleViewOnceCommand, vvUnwrap, vvResolveMessage, vvDownload, makeHaywhyContext };
