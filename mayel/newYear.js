const BOLD_ITALIC_UPPER = 0x1D468;
const BOLD_ITALIC_LOWER = 0x1D482;
const SCRIPT_UPPER = 0x1D49C;
const SCRIPT_LOWER = 0x1D4B6;
const SCRIPT_SMALL = 0x1D4C8;
const BOLD_SCRIPT_UPPER = 0x1D4D0;
const BOLD_SCRIPT_LOWER = 0x1D4EA;
const DOUBLE_STRUCK_UPPER = 0x1D538;
const DOUBLE_STRUCK_LOWER = 0x1D552;
const SANS_BOLD_UPPER = 0x1D5D4;
const SANS_BOLD_LOWER = 0x1D5EE;
const MONOSPACE_UPPER = 0x1D670;
const MONOSPACE_LOWER = 0x1D68A;

const SCRIPT_EXCEPTIONS = new Map([
  ["B", "ℬ"],
  ["E", "ℰ"],
  ["F", "ℱ"],
  ["H", "ℋ"],
  ["I", "ℐ"],
  ["L", "ℒ"],
  ["M", "ℳ"],
  ["R", "ℛ"],
  ["e", "ℯ"],
  ["g", "ℊ"],
  ["o", "ℴ"],
]);

function mapAscii(text, upperBase, lowerBase, exceptions = null) {
  return Array.from(String(text || "")).map((ch) => {
    if (exceptions?.has(ch)) return exceptions.get(ch);
    const code = ch.codePointAt(0);
    if (code >= 65 && code <= 90) return String.fromCodePoint(upperBase + code - 65);
    if (code >= 97 && code <= 122) return String.fromCodePoint(lowerBase + code - 97);
    return ch;
  }).join("");
}

function boldItalic(text) {
  return mapAscii(text, BOLD_ITALIC_UPPER, BOLD_ITALIC_LOWER);
}

function script(text) {
  return mapAscii(text, SCRIPT_UPPER, SCRIPT_LOWER, SCRIPT_EXCEPTIONS);
}

function boldScript(text) {
  return mapAscii(text, BOLD_SCRIPT_UPPER, BOLD_SCRIPT_LOWER);
}

function doubleStruck(text) {
  return mapAscii(text, DOUBLE_STRUCK_UPPER, DOUBLE_STRUCK_LOWER);
}

function sansBold(text) {
  return mapAscii(text, SANS_BOLD_UPPER, SANS_BOLD_LOWER);
}

function monospace(text) {
  return mapAscii(text, MONOSPACE_UPPER, MONOSPACE_LOWER);
}

function smallCaps(text) {
  const map = {
    a: "ᴀ", b: "ʙ", c: "ᴄ", d: "ᴅ", e: "ᴇ", f: "ғ", g: "ɢ", h: "ʜ", i: "ɪ",
    j: "ᴊ", k: "ᴋ", l: "ʟ", m: "ᴍ", n: "ɴ", o: "ᴏ", p: "ᴘ", q: "ǫ", r: "ʀ",
    s: "s", t: "ᴛ", u: "ᴜ", v: "ᴠ", w: "ᴡ", x: "x", y: "ʏ", z: "ᴢ",
  };
  return Array.from(String(text || "").toLowerCase()).map((ch) => map[ch] || ch).join("");
}

function cleanName(value, fallback = "Friend", maxLength = 28) {
  const cleaned = String(value || "")
    .replace(/[^\p{L}\p{N} _.'-]/gu, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLength)
    .trim();
  return cleaned || fallback;
}

function cleanBotName(value) {
  return cleanName(value, "HAYWHY_APEX", 32).toUpperCase();
}

function celebrationYear(date = new Date()) {
  const year = Number(date.getFullYear());
  return Number.isFinite(year) && year > 0 ? year + 1 : 2027;
}

function buildNewYearText({ name, botName, date } = {}) {
  const person = cleanName(name, "Friend", 24);
  const bot = cleanBotName(botName);
  const year = celebrationYear(date instanceof Date ? date : new Date(date));
  const top = "🎆━━━━━━━━━━━━━━━━━━🎆";
  const bottom = "🎇━━━━━━━━━━━━━━━━━━🎇";

  return [
    top,
    `✨ ${script("Happy New Year")} ✨`,
    "",
    `${boldScript(bot)}`,
    `${doubleStruck(String(year))} ${sansBold("IS HERE!")}`,
    "",
    `🎉 ${boldItalic(`Welcome ${year}, ${person}!`)} 🎊`,
    `${script("A brand-new chapter begins")}`,
    "",
    "🥂 New dreams, new wins, new blessings!",
    "💫 May your year sparkle with success",
    "❤️ Love, peace, health & happiness",
    "🚀 Bigger goals. Brighter days. Bolder moves.",
    "",
    `✨ ${monospace("HAPPY NEW YEAR")} ✨`,
    `🎆 ${smallCaps("Haywhy Apex")} 🎆`,
    bottom,
  ].join("\n");
}

function buildNewYearReadyText({ name, botName, date } = {}) {
  const person = cleanName(name, "Friend", 24);
  const bot = cleanBotName(botName);
  const year = celebrationYear(date instanceof Date ? date : new Date(date));
  const top = "🎇━━━━━━━━━━━━━━━━━━🎇";
  const bottom = "🎆━━━━━━━━━━━━━━━━━━🎆";

  return [
    top,
    `✨ ${script("New Year Ready")} ✨`,
    "",
    `${boldScript(bot)}`,
    `${doubleStruck(String(year))} ${sansBold("I AM READY!")}`,
    "",
    `🚀 ${boldItalic(`${person} is ready for ${year}!`)} 🚀`,
    `${script("Locked in for a brand-new chapter")}`,
    "",
    "🎯 New goals. New energy. New wins.",
    "🥂 Ready to shine brighter than ever",
    "💫 No fear. No limits. Just elevation.",
    "❤️ Love, peace, health & big blessings",
    "",
    `✨ ${monospace("NEW YEAR READY")} ✨`,
    `🎆 ${smallCaps("Haywhy Apex")} 🎆`,
    bottom,
  ].join("\n");
}

const DEV_WISH_LINES = [
  "Getting ready — new year, new energy! 🚀",
  "Locked in and ready for the New Year! 🔥",
  "Warming up for a bigger year ahead! ✨",
  "Ready, set, New Year — let's go! 🎆",
  "New year loading… I'm fully ready! 💫",
];

function buildDevWishText({ name, botName, date } = {}) {
  const person = cleanName(name, "Friend", 24);
  const bot = cleanBotName(botName);
  const year = celebrationYear(date instanceof Date ? date : new Date(date));
  const line = DEV_WISH_LINES[Math.floor(Math.random() * DEV_WISH_LINES.length)];

  return [
    `✨ ${script("Dev Wish")} ✨`,
    `${boldScript(bot)}`,
    "",
    `🚀 ${boldItalic(`${person} is getting ready for ${year}!`)} 🚀`,
    line,
    "",
    `🎆 ${smallCaps("Haywhy Apex")} 🎆`,
  ].join("\n");
}

function buildKnockoutContext({ botName, botPic, newsletterUrl, title, body } = {}) {
  const bot = cleanBotName(botName);
  const pic = typeof botPic === "string" && /^https?:\/\//i.test(botPic) ? botPic : undefined;
  const src = typeof newsletterUrl === "string" && /^https?:\/\//i.test(newsletterUrl) ? newsletterUrl : undefined;
  // Keep this minimal, like the bot's working createContext(): a full
  // externalAdReply with renderLargerThumbnail + thumbnail URLs is dropped
  // by WhatsApp when the thumbnail cannot be fetched/validated.
  const externalAdReply = {
    title: title || `🎆 ${bot} NEW YEAR CELEBRATION 🎆`,
    body: body || "✨ Tap to celebrate the New Year ✨",
    mediaType: 1,
    showAdAttribution: true,
    renderLargerThumbnail: false,
  };
  if (pic) {
    externalAdReply.thumbnailUrl = pic;
    externalAdReply.mediaUrl = pic;
  }
  if (src) externalAdReply.sourceUrl = src;
  return { externalAdReply };
}

function buildNewYearInteractiveMessage({ text, botName, botPic, newsletterUrl, botFooter, variant = "newyear" } = {}) {
  const bot = cleanBotName(botName);
  const footer = String(botFooter || "ᴘᴏᴡᴇʀᴇᴅ ʙʏ 👾𝒟𝐸𝒱-𝐻𝒜𝒴𝒲𝐻𝒴🤖").trim();
  const ready = variant === "ready";
  return {
    header: {
      title: ready ? `🚀 ${bot} 🚀` : `🎆 ${bot} 🎆`,
      subtitle: ready ? "✨ New Year Ready ✨" : "✨ Happy New Year Celebration ✨",
      hasMediaAttachment: false,
    },
    body: { text },
    footer: { text: `🥳 ${footer}` },
    contextInfo: buildKnockoutContext({
      botName,
      botPic,
      newsletterUrl,
      title: ready ? `🚀 ${bot} NEW YEAR READY 🚀` : undefined,
      body: ready ? "🚀 Tap — I'm ready for the New Year 🚀" : undefined,
    }),
    nativeFlowMessage: {
      buttons: [
        {
          name: "cta_url",
          buttonParamsJson: JSON.stringify({
            display_text: ready ? "🚀 Celebrate on WhatsApp Channel" : "🎉 Celebrate on WhatsApp Channel",
            url: newsletterUrl || "https://whatsapp.com",
          }),
        },
        {
          name: "cta_copy",
          buttonParamsJson: JSON.stringify({
            display_text: ready ? "✨ Copy New Year Ready Wish" : "✨ Copy New Year Wish",
            copy_code: text,
          }),
        },
      ],
    },
  };
}

function buildNewYearExtendedText({ text, botName, botPic, newsletterUrl, variant = "newyear" } = {}) {
  const ready = variant === "ready";
  return {
    text,
    backgroundArgb: ready ? 0xFF071A33 : 0xFF1B1035,
    textArgb: ready ? 0xFF7DD3FC : 0xFFFFD700,
    font: 3,
    previewType: 0,
    contextInfo: buildKnockoutContext({
      botName,
      botPic,
      newsletterUrl,
      title: ready ? `🚀 ${cleanBotName(botName)} NEW YEAR READY 🚀` : undefined,
      body: ready ? "🚀 Tap — I'm ready for the New Year 🚀" : undefined,
    }),
  };
}

// prince-baileys (keithbaileys) only applies the knockout background when the
// color is passed as a "#RRGGBB" string via sendMessage options
// ({ backgroundColor, font }); a numeric ARGB option is silently dropped by
// assertColor in this fork. This payload is the reliable delivery path:
//   Prince.sendMessage(from, payload.content, { quoted: mek, ...payload.options })
function buildKnockoutSendPayload({ text, botName, botPic, newsletterUrl, variant = "newyear" } = {}) {
  const ready = variant === "ready";
  return {
    content: {
      text,
      contextInfo: buildKnockoutContext({
        botName,
        botPic,
        newsletterUrl,
        title: ready ? `🚀 ${cleanBotName(botName)} NEW YEAR READY 🚀` : undefined,
        body: ready ? "🚀 Tap — I'm ready for the New Year 🚀" : undefined,
      }),
    },
    options: {
      backgroundColor: ready ? "#071A33" : "#1B1035",
      font: 3,
    },
  };
}

// Every working interactive popup in this bot (prince/search.js,
// prince/sports.js) wraps the interactiveMessage in a viewOnceMessage with
// messageContextInfo. A bare interactiveMessage is silently dropped by
// WhatsApp, so always send it through this wrapper.
function buildWrappedInteractiveContent(interactiveMessage) {
  return {
    viewOnceMessage: {
      message: {
        messageContextInfo: {
          deviceListMetadata: {},
          deviceListMetadataVersion: 2,
        },
        interactiveMessage,
      },
    },
  };
}

// WhatsApp "background blast" bubble (the WhatsApp equivalent of the iOS
// full-screen laser effect): a single extendedTextMessage carrying
// backgroundArgb + textArgb + a valid FontType. FontType values in this
// proto are 0,1,2,6,7,8,9,10 — font 3 does not exist and makes WhatsApp
// drop the whole message, which is why earlier attempts only reacted.
// Send directly with generateWAMessageFromContent + relayMessage and NO
// extra contextInfo, so nothing else can cause a silent drop.
function buildBlastContent({ text, variant = "newyear" } = {}) {
  const ready = variant === "ready";
  return {
    extendedTextMessage: {
      text,
      backgroundArgb: ready ? 0xFF071A33 : 0xFF1B1035,
      textArgb: ready ? 0xFF7DD3FC : 0xFFFFD700,
      font: 1,
      previewType: 0,
    },
  };
}

module.exports = {
  boldItalic,
  script,
  boldScript,
  doubleStruck,
  sansBold,
  monospace,
  smallCaps,
  cleanName,
  cleanBotName,
  celebrationYear,
  buildNewYearText,
  buildNewYearReadyText,
  buildDevWishText,
  DEV_WISH_LINES,
  buildKnockoutContext,
  buildNewYearInteractiveMessage,
  buildNewYearExtendedText,
  buildKnockoutSendPayload,
  buildWrappedInteractiveContent,
  buildBlastContent,
};
