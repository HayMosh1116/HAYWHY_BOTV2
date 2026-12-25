const test = require("node:test");
const assert = require("node:assert/strict");
const {
  boldItalic,
  script,
  boldScript,
  doubleStruck,
  sansBold,
  monospace,
  smallCaps,
  celebrationYear,
  buildNewYearText,
  buildNewYearReadyText,
  buildDevWishText,
  buildKnockoutContext,
  buildNewYearInteractiveMessage,
  buildNewYearExtendedText,
  buildKnockoutSendPayload,
  buildWrappedInteractiveContent,
  buildBlastContent,
} = require("../mayel/newYear");

test("Unicode fancy font helpers convert ASCII letters", () => {
  assert.equal(boldItalic("Abc"), "𝑨𝒃𝒄");
  assert.equal(script("Be"), "ℬℯ");
  assert.equal(boldScript("Ab"), "𝓐𝓫");
  assert.equal(doubleStruck("2027"), "2027");
  assert.equal(sansBold("AB"), "𝗔𝗕");
  assert.equal(monospace("AB"), "𝙰𝙱");
  assert.equal(smallCaps("Haywhy"), "ʜᴀʏᴡʜʏ");
});

test("New Year text uses next year and celebration emojis", () => {
  assert.equal(celebrationYear(new Date("2026-12-25T10:00:00Z")), 2027);
  const text = buildNewYearText({
    name: "Ibrahim",
    botName: "HAYWHY_APEX",
    date: new Date("2026-12-25T10:00:00Z"),
  });
  assert.match(text, /2027/);
  assert.match(text, /🎉/);
  assert.match(text, /🥂/);
  assert.match(text, /𝓗𝓐𝓨𝓦𝓗𝓨_𝓐𝓟𝓔𝓧/);
  assert.match(text, /ʜᴀʏᴡʜʏ ᴀᴘᴇx/);
});

test("New Year Ready text and knockout payload use the ready variant", () => {
  const text = buildNewYearReadyText({
    name: "Ibrahim",
    botName: "HAYWHY_APEX",
    date: new Date("2026-12-25T10:00:00Z"),
  });
  assert.match(text, /2027/);
  assert.match(text, /🚀/);
  assert.match(text, /𝓗𝓐𝓨𝓦𝓗𝓨_𝓐𝓟𝓔𝓧/);
  assert.match(text, /ʜᴀʏᴡʜʏ ᴀᴘᴇx/);

  const interactive = buildNewYearInteractiveMessage({
    text,
    botName: "HAYWHY_APEX",
    botPic: "https://example.com/bot.jpg",
    newsletterUrl: "https://whatsapp.com/channel/test",
    botFooter: "Powered by HAYWHY",
    variant: "ready",
  });
  assert.match(interactive.header.subtitle, /New Year Ready/);
  assert.match(interactive.contextInfo.externalAdReply.title, /NEW YEAR READY/);
  assert.equal(interactive.contextInfo.externalAdReply.renderLargerThumbnail, false);
  assert.match(interactive.nativeFlowMessage.buttons[1].buttonParamsJson, /Copy New Year Ready Wish/);

  const extended = buildNewYearExtendedText({
    text,
    botName: "HAYWHY_APEX",
    botPic: "https://example.com/bot.jpg",
    newsletterUrl: "https://whatsapp.com/channel/test",
    variant: "ready",
  });
  assert.equal(extended.backgroundArgb, 0xFF071A33);
  assert.equal(extended.textArgb, 0xFF7DD3FC);
});

test("knockout payload builders include background ad reply and buttons", () => {
  const text = buildNewYearText({ name: "Apex", botName: "HAYWHY_APEX", date: new Date("2026-01-01T00:00:00Z") });
  const interactive = buildNewYearInteractiveMessage({
    text,
    botName: "HAYWHY_APEX",
    botPic: "https://example.com/bot.jpg",
    newsletterUrl: "https://whatsapp.com/channel/test",
    botFooter: "Powered by HAYWHY",
  });
  assert.equal(interactive.body.text, text);
  assert.equal(interactive.header.title, "🎆 HAYWHY_APEX 🎆");
  assert.equal(interactive.contextInfo.externalAdReply.renderLargerThumbnail, false);
  assert.equal(interactive.nativeFlowMessage.buttons.length, 2);
  assert.match(interactive.nativeFlowMessage.buttons[0].buttonParamsJson, /cta_url|Celebrate/);

  const extended = buildNewYearExtendedText({
    text,
    botName: "HAYWHY_APEX",
    botPic: "https://example.com/bot.jpg",
    newsletterUrl: "https://whatsapp.com/channel/test",
  });
  assert.equal(extended.text, text);
  assert.equal(extended.backgroundArgb, 0xFF1B1035);
  assert.equal(extended.textArgb, 0xFFFFD700);
  assert.equal(extended.contextInfo.externalAdReply.showAdAttribution, true);

  const context = buildKnockoutContext({ botName: "HAYWHY_APEX" });
  assert.match(context.externalAdReply.title, /HAYWHY_APEX/);
});

test("knockout send payload uses string backgroundColor so Baileys applies the blast", () => {
  const payload = buildKnockoutSendPayload({
    text: "hello",
    botName: "HAYWHY_APEX",
    botPic: "https://example.com/bot.jpg",
    newsletterUrl: "https://whatsapp.com/channel/test",
  });
  assert.equal(payload.content.text, "hello");
  assert.equal(payload.options.backgroundColor, "#1B1035");
  assert.equal(payload.options.font, 3);
  assert.equal(payload.content.contextInfo.externalAdReply.renderLargerThumbnail, false);

  const ready = buildKnockoutSendPayload({ text: "ready", botName: "HAYWHY_APEX", variant: "ready" });
  assert.equal(ready.options.backgroundColor, "#071A33");
  assert.match(ready.content.contextInfo.externalAdReply.title, /NEW YEAR READY/);
});

test("wrapped interactive content matches the working search/sports popup format", () => {
  const interactive = buildNewYearInteractiveMessage({ text: "hi", botName: "HAYWHY_APEX" });
  const wrapped = buildWrappedInteractiveContent(interactive);
  assert.deepEqual(Object.keys(wrapped), ["viewOnceMessage"]);
  assert.equal(wrapped.viewOnceMessage.message.messageContextInfo.deviceListMetadataVersion, 2);
  assert.equal(wrapped.viewOnceMessage.message.interactiveMessage, interactive);
});

test("blast content carries valid WhatsApp background colors and font", () => {
  const blast = buildBlastContent({ text: "hello", variant: "newyear" });
  assert.equal(blast.extendedTextMessage.text, "hello");
  assert.equal(blast.extendedTextMessage.backgroundArgb, 0xFF1B1035);
  assert.equal(blast.extendedTextMessage.textArgb, 0xFFFFD700);
  assert.equal(blast.extendedTextMessage.font, 1);
  assert.equal(blast.extendedTextMessage.contextInfo, undefined);

  const ready = buildBlastContent({ text: "ready", variant: "ready" });
  assert.equal(ready.extendedTextMessage.backgroundArgb, 0xFF071A33);
  assert.equal(ready.extendedTextMessage.textArgb, 0xFF7DD3FC);
});

test("Dev Wish text is short, uses next year, and stays getting-ready themed", () => {
  const text = buildDevWishText({
    name: "Ibrahim",
    botName: "HAYWHY_APEX",
    date: new Date("2026-12-25T10:00:00Z"),
  });
  assert.match(text, /2027/);
  assert.match(text, /🚀/);
  assert.match(text, /𝓗𝓐𝓨𝓦𝓗𝓨_𝓐𝓟𝓔𝓧/);
  assert.match(text, /ʜᴀʏᴡʜʏ ᴀᴘᴇx/);
  assert.ok(text.split("\n").length <= 8, "Dev Wish should stay short");
});
