const { gmd } = require("../mayel");
const {
  buildNewYearText,
  buildNewYearReadyText,
  buildDevWishText,
  buildBlastContent,
} = require("../mayel/newYear");
const { generateWAMessageFromContent } = require("prince-baileys");

// WhatsApp background blast: one extendedTextMessage with backgroundArgb +
// textArgb + a valid FontType (1 = SYSTEM_TEXT). This is WhatsApp's version
// of the full-screen laser burst (e.g. iOS "Pew pew") — the whole bubble
// renders in the blast colors. Sent directly via relayMessage with no extra
// contextInfo. Plain text is only a fallback if the blast send itself fails,
// so users see one clean blast bubble (confirmed in user recording).
async function sendCelebration({ from, Prince, mek, text, variant, logTag }) {
  if (typeof Prince?.relayMessage === "function") {
    try {
      const message = generateWAMessageFromContent(from, buildBlastContent({ text, variant }), { quoted: mek });
      await Prince.relayMessage(from, message.message, { messageId: message.key.id });
      return true;
    } catch (error) {
      console.error(`[${logTag}] Blast send failed, using plain text:`, error?.message || error);
    }
  }

  await Prince.sendMessage(from, { text }, { quoted: mek });
  return false;
}

gmd({
  pattern: "newyear",
  aliases: ["happynewyear", "hny", "newyear2027", "celebrate"],
  category: "fun",
  react: "🎆",
  description: "Beautiful fancy-font New Year celebration with WhatsApp background blast",
}, async (from, Prince, conText) => {
  const { mek, reply, react, q, pushName, botName } = conText || {};
  try {
    await react?.("🎆");

    const suppliedName = String(q || "").trim().slice(0, 32);
    const text = buildNewYearText({
      name: suppliedName || pushName,
      botName,
      date: new Date(),
    });

    await sendCelebration({ from, Prince, mek, text, variant: "newyear", logTag: "NEWYEAR" });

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
  description: "New Year Ready fancy-font celebration with WhatsApp background blast",
}, async (from, Prince, conText) => {
  const { mek, reply, react, q, pushName, botName } = conText || {};
  try {
    await react?.("🚀");

    const suppliedName = String(q || "").trim().slice(0, 32);
    const text = buildNewYearReadyText({
      name: suppliedName || pushName,
      botName,
      date: new Date(),
    });

    await sendCelebration({ from, Prince, mek, text, variant: "ready", logTag: "NEWYRADDY" });

    await react?.("🥳");
  } catch (error) {
    console.error("[NEWYRADDY] Command failed:", error?.message || error);
    await react?.("❌");
    await reply("🚀 New Year Ready! 🚀\n\nLocked in for new goals, new wins and big blessings! 🥳✨");
  }
});

gmd({
  pattern: "devwish",
  aliases: ["devwishes", "gettingready", "readywish"],
  category: "fun",
  react: "✨",
  description: "Short getting-ready New Year wish with WhatsApp background blast",
}, async (from, Prince, conText) => {
  const { mek, reply, react, botName, ownerName } = conText || {};
  try {
    await react?.("✨");

    // Dev Wish always represents the configured bot owner, not the person
    // who happens to run the command or a name typed after the command.
    const text = buildDevWishText({
      name: ownerName,
      botName,
      date: new Date(),
    });

    await sendCelebration({ from, Prince, mek, text, variant: "ready", logTag: "DEVWISH" });

    await react?.("🥳");
  } catch (error) {
    console.error("[DEVWISH] Command failed:", error?.message || error);
    await react?.("❌");
    await reply("✨ Getting ready for the New Year! ✨\n\nNew energy, new wins — let's go! 🚀");
  }
});
