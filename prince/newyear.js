const { gmd } = require("../mayel");
const { buildNewYearText, buildNewYearReadyText, buildNewYearInteractiveMessage, buildNewYearExtendedText } = require("../mayel/newYear");
const { generateWAMessageFromContent } = require("prince-baileys");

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

    let sent = false;
    if (typeof Prince?.relayMessage === "function") {
      try {
        const message = generateWAMessageFromContent(
          from,
          {
            interactiveMessage: buildNewYearInteractiveMessage({
              text,
              botName,
              botPic,
              newsletterUrl,
              botFooter,
            }),
          },
          { quoted: mek },
        );
        await Prince.relayMessage(from, message.message, { messageId: message.key.id });
        sent = true;
      } catch (error) {
        console.error("[NEWYEAR] Interactive popup failed, using knockout text fallback:", error?.message || error);
      }
    }

    if (!sent) {
      await Prince.sendMessage(
        from,
        buildNewYearExtendedText({ text, botName, botPic, newsletterUrl }),
        { quoted: mek },
      );
    }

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

    let sent = false;
    if (typeof Prince?.relayMessage === "function") {
      try {
        const message = generateWAMessageFromContent(
          from,
          {
            interactiveMessage: buildNewYearInteractiveMessage({
              text,
              botName,
              botPic,
              newsletterUrl,
              botFooter,
              variant: "ready",
            }),
          },
          { quoted: mek },
        );
        await Prince.relayMessage(from, message.message, { messageId: message.key.id });
        sent = true;
      } catch (error) {
        console.error("[NEWYRADDY] Interactive popup failed, using knockout text fallback:", error?.message || error);
      }
    }

    if (!sent) {
      await Prince.sendMessage(
        from,
        buildNewYearExtendedText({ text, botName, botPic, newsletterUrl, variant: "ready" }),
        { quoted: mek },
      );
    }

    await react?.("🥳");
  } catch (error) {
    console.error("[NEWYRADDY] Command failed:", error?.message || error);
    await react?.("❌");
    await reply("🚀 New Year Ready! 🚀\n\nLocked in for new goals, new wins and big blessings! 🥳✨");
  }
});
