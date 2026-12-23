const test = require("node:test");
const assert = require("node:assert/strict");
const Module = require("module");

const registrations = [];
let downloadMode = "success";
let streamCalls = 0;
const baileysStub = {
    downloadMediaMessage: async () => {
        if (downloadMode === "fail") throw new Error("primary download failed");
        return Buffer.from("MEDIA");
    },
    downloadContentFromMessage: async function* () {
        streamCalls++;
        yield Buffer.from("STREAM");
    },
};
const originalLoad = Module._load;
Module._load = function (request, parent, isMain) {
    if (request === "../mayel" && parent?.filename?.endsWith("viewonce-plugin.js")) {
        return { gmd: (meta, handler) => registrations.push({ meta, handler }) };
    }
    if (request === "prince-baileys") return baileysStub;
    return originalLoad.call(this, request, parent, isMain);
};

const plugin = require("../prince/viewonce-plugin");
Module._load = originalLoad;

const viewOnceImage = (extra = {}) => ({
    viewOnceMessageV2: {
        message: {
            imageMessage: {
                mediaKey: Buffer.from([1, 2, 3]),
                mimetype: "image/jpeg",
                caption: "original caption",
                ...extra,
            },
        },
    },
});

test("registers only the supplied vv and vv2 commands and aliases", () => {
    assert.deepEqual(registrations.map((x) => x.meta.pattern), ["vv2", "vv"]);
    assert.deepEqual(registrations[0].meta.aliases, ["getvv2", "viewonce2"]);
    assert.deepEqual(registrations[1].meta.aliases, ["getvv", "viewonce"]);
});

test("unwraps V1, V2, V2 extension, ephemeral and document-caption wrappers", () => {
    const cases = [
        [{ viewOnceMessage: { message: { videoMessage: { viewOnce: true } } } }, "videoMessage"],
        [viewOnceImage(), "imageMessage"],
        [{ viewOnceMessageV2Extension: { message: { audioMessage: { viewOnce: true, ptt: true } } } }, "audioMessage"],
        [{ ephemeralMessage: { message: viewOnceImage() } }, "imageMessage"],
        [{ documentWithCaptionMessage: { message: { viewOnceMessageV2: { message: { documentMessage: { viewOnce: true } } } } } }, "documentMessage"],
        [{ viewOnceMessageV2: { message: { stickerMessage: { viewOnce: true } } } }, "stickerMessage"],
    ];
    for (const [message, expected] of cases) {
        const actual = plugin.vvUnwrap(message);
        assert.equal(actual.innerType, expected);
        assert.equal(actual.isViewOnce, true);
    }
});

test("rejects ordinary media that is not marked view-once", () => {
    const actual = plugin.vvUnwrap({ imageMessage: { mimetype: "image/jpeg" } });
    assert.equal(actual.isViewOnce, false);
});

test("resolves the full stored original and tries the alternate LID JID", async () => {
    const calls = [];
    const conn = {
        loadMessage: async (jid, id) => {
            calls.push([jid, id]);
            if (jid === "123@lid") return { message: viewOnceImage() };
            return null;
        },
    };
    const resolved = await plugin.vvResolveMessage(conn, {
        fakeObj: { key: { remoteJid: "group@g.us", remoteJidAlt: "123@lid", id: "MSG-1" } },
    });
    assert.equal(resolved.target.innerType, "imageMessage");
    assert.deepEqual(calls, [["group@g.us", "MSG-1"], ["123@lid", "MSG-1"]]);
});

test("downloads through the stream fallback when downloadMediaMessage fails", async () => {
    downloadMode = "fail";
    streamCalls = 0;
    const resolved = {
        key: { remoteJid: "chat@s.whatsapp.net", id: "MSG-2" },
        target: plugin.vvUnwrap(viewOnceImage()),
    };
    const result = await plugin.vvDownload({
        updateMediaMessage: async () => {},
    }, resolved);
    assert.equal(result.buffer.toString(), "STREAM");
    assert.equal(streamCalls, 1);
    downloadMode = "success";
});

test(".vv sends back to the same chat and quotes the command", async () => {
    const command = registrations.find((x) => x.meta.pattern === "vv");
    const sent = [];
    const mek = {
        key: { remoteJid: "group@g.us", participant: "owner@s.whatsapp.net" },
        message: { extendedTextMessage: { contextInfo: {
            stanzaId: "VIEW-1",
            participant: "sender@s.whatsapp.net",
            quotedMessage: viewOnceImage(),
        } } },
    };
    const conn = { sendMessage: async (...args) => sent.push(args) };
    const conText = { mek, sender: "owner@s.whatsapp.net", isSuperUser: true, reply: async () => {} };
    await command.handler("group@g.us", conn, conText);
    assert.equal(sent.length, 1);
    assert.equal(sent[0][0], "group@g.us");
    assert.equal(sent[0][1].image.toString(), "MEDIA");
    assert.equal(sent[0][1].caption, "original caption");
    assert.equal(sent[0][2].quoted, mek);
});

test(".vv2 sends privately to the command sender without quoting", async () => {
    const command = registrations.find((x) => x.meta.pattern === "vv2");
    const sent = [];
    const mek = {
        key: { remoteJid: "group@g.us", participant: "owner@s.whatsapp.net" },
        message: { extendedTextMessage: { contextInfo: {
            stanzaId: "VIEW-2",
            participant: "sender@s.whatsapp.net",
            quotedMessage: viewOnceImage(),
        } } },
    };
    const conn = { sendMessage: async (...args) => sent.push(args) };
    const conText = { mek, sender: "owner@s.whatsapp.net", isSuperUser: true, reply: async () => {} };
    await command.handler("group@g.us", conn, conText);
    assert.equal(sent.length, 1);
    assert.equal(sent[0][0], "owner@s.whatsapp.net");
    assert.equal(sent[0][1].image.toString(), "MEDIA");
    assert.deepEqual(sent[0][2], {});
});

test("blocks non-owner use without downloading or sending media", async () => {
    const command = registrations.find((x) => x.meta.pattern === "vv");
    let sent = 0;
    let replied = "";
    const conn = { sendMessage: async () => { sent++; } };
    const conText = {
        mek: { message: {} },
        sender: "not-owner@s.whatsapp.net",
        isSuperUser: false,
        reply: async (message) => { replied = message; },
    };
    await command.handler("chat@s.whatsapp.net", conn, conText);
    assert.match(replied, /owner only/i);
    assert.equal(sent, 0);
});
