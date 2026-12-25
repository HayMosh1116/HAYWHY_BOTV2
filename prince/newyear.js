const { gmd } = require("../mayel");
const {
  buildNewYearText,
  buildNewYearReadyText,
  buildNewYearInteractiveMessage,
  buildKnockoutSendPayload,
  buildWrappedInteractiveContent,
} = require("../mayel/newYear");
const { generateWAMessageFromContent } = require("prince-baileys");

// Sends the New Year celebration so it actually shows on WhatsApp:
// 1. Plain text first — identical to every working command in this bot
//    (Prince.sendMessage(from, { text }, { quoted: mek })). This guarantees
//    the fancy text is visible even if WhatsApp rejects the fancy formats.
// 2. Knockout background copy via sendMessage { backgroundColor, font }.
// 3. Interactive popup card wrapped in viewOnceMessage (the format used by
//    the working search/sports popups; a bare interactiveMessage is dropped).
async function sendCelebration({ from, Prince, mek, text, botName, botPic, newsletterUrl, botFooter, variant, logTag }) {
  await Prince.sendMessage(from, { text }, { quoted: mek });

  try {
    const payload = buildKnockoutSendPayload({ text, botName, botPic, newsletterUrl, variant });
    await Prince.sendMessage(from, payload.content, { quoted: mek, ...payload.options });
  } catch (error) {
    console.error(`[${logTag}] Knockout background send failed after plain text:`, error?.message || error);
  }

  if (typeof Prince?.relayMessage === "function") {
    try {
      const message = generateWAMessageFromContent(
        from,
        buildWrappedInteractiveContent(
          buildNewYearInteractiveMessage({ text, botName, botPic, newsletterUrl, botFooter, variant }),
        ),
        { quoted: mek },
      );
      await Prince.relayMessage(from, message.message, { messageId: message.key.id });
    } catch (error) {
      console.error(`[${logTag}] Popup card failed after text:`, error?.message || error);
    }
  }
}

gmd({
  pattern: "newyear",
  aliases: ["happynewyear", "hny", "newyear2027", "celebrate"],
  category: "fun",
  react: "🎆",
  description: "Beautiful fancy-font New Year celebration with WhatsApp background pop-up effect",
}, async (from, Prince, conText) => {
  const { mek, reply, react, q, pushName, botName, botPic, newsletterUrl, botFooter } = conText || {};
  try {
    await react?.("🎆");

    const suppliedName = String(q || "").trim().slice(0, 32);
    const text = buildNewYearText({
      name: suppliedName || pushName,
      botName,
      date: new Date(),
    });

    await sendCelebration({ from, Prince, mek, text, botName, botPic, newsletterUrl, botFooter, variant: "newyear", logTag: "NEWYEAR" });

    await react?.("🥳");
  } catch (error) {
    console.error("[NEWYEAR] Command failed:", error?.message || error);
    await react?.("❌");
    await reply("🎆 Happy New Year! 🎆\n\nMay your year be filled with joy, success, love and celebration! 🥳✨");
  }
});

gmd({
  pattern: "newyraddy",
  aliases: ["newyearready", "readyfornewyear", "newyrready"],
  category: "fun",
  react: "🚀",
  description: "New Year Ready fancy-font celebration with WhatsApp knockout background pop-up",
}, async (from, Prince, conText) => {
  const { mek, reply, react, q, pushName, botName, botPic, newsletterUrl, botFooter } = conText || {};
  try {
    await react?.("🚀");

    const suppliedName = String(q || "").trim().slice(0, 32);
    const text = buildNewYearReadyText({
      name: suppliedName || pushName,
      botName,
      date: new Date(),
    });

    await sendCelebration({ from, Prince, mek, text, botName, botPic, newsletterUrl, botFooter, variant: "ready", logTag: "NEWYRADDY" });

    await react?.("🥳");
  } catch (error) {
    console.error("[NEWYRADDY] Command failed:", error?.message || error);
    await react?.("❌");
    await reply("🚀 New Year Ready! 🚀\n\nLocked in for new goals, new wins and big blessings! 🥳✨");
  }
});
