const PING_EMOJIS = [
  // Colours, hearts and reactions
  "💜", "💟", "❤️", "🩷", "💙", "🩵", "💚", "💛", "🧡", "🤍", "🖤", "🤎",
  "💖", "💗", "💓", "💞", "💕", "💘", "💝", "💌", "🥰", "😍", "🥹", "🫶",
  // Bot, developer and technology
  "🤖", "👾", "👽", "🛸", "🦾", "🧠", "💻", "🖥️", "⌨️", "🖱️", "⚙️", "🔧",
  "🛠️", "🔩", "🔋", "📡", "🌐", "🛰️", "🔐", "🔒", "🧑‍💻", "👨‍💻", "👩‍💻",
  "💡", "📱", "📲", "🧩", "🪄", "🎮", "🕹️", "🎯", "🧪", "🧬",
  // Energy, space and celebration
  "⚡", "🔥", "🚀", "🌟", "✨", "💫", "⭐", "🌈", "☄️", "🌙", "🌍", "🌎",
  "🌏", "🎉", "🎊", "🏆", "👑", "💎", "🎧", "🎵", "🪐", "🌠", "☀️", "🌤️",
  // Fun extras
  "🦄", "🐉", "🐺", "🦊", "🐼", "🐸", "🦋", "🌸", "🌺", "🌻", "🌹", "🍀",
  "🌴", "🍁", "😎", "🥳", "😈", "👻", "💀", "🫡",
  // Country flags
  "🇳🇬", "🇺🇸", "🇬🇧", "🇨🇦", "🇦🇺", "🇩🇪", "🇫🇷", "🇯🇵", "🇰🇷", "🇧🇷",
  "🇿🇦", "🇬🇭", "🇰🇪", "🇸🇦", "🇦🇪", "🇮🇳", "🇨🇳", "🇹🇷", "🇪🇸", "🇮🇹",
  "🇳🇿", "🇵🇭", "🇵🇰", "🇪🇬", "🇹🇿", "🇺🇬", "🇷🇺", "🇲🇽", "🇳🇱", "🇸🇪",
];

const SCRIPT_UPPER = [..."𝓐𝓑𝓒𝓓𝓔𝓕𝓖𝓗𝓘𝓙𝓚𝓛𝓜𝓝𝓞𝓟𝓠𝓡𝓢𝓣𝓤𝓥𝓦𝓧𝓨𝓩"];
const SCRIPT_LOWER = [..."𝓪𝓫𝓬𝓭𝓮𝓯𝓰𝓱𝓲𝓳𝓴𝓵𝓶𝓷𝓸𝓹𝓺𝓻𝓼𝓽𝓾𝓿𝔀𝔁𝔂𝔃"];
const CURSIVE_MAP = Object.fromEntries([
  ...[..."ABCDEFGHIJKLMNOPQRSTUVWXYZ"].map((letter, index) => [letter, SCRIPT_UPPER[index]]),
  ...[..."abcdefghijklmnopqrstuvwxyz"].map((letter, index) => [letter, SCRIPT_LOWER[index]]),
]);

function toCursive(value) {
  return [...String(value ?? "").normalize("NFKD")]
    .map((character) => CURSIVE_MAP[character] || character)
    .join("");
}

function pickPingEmoji(exclude) {
  const available = exclude ? PING_EMOJIS.filter((emoji) => emoji !== exclude) : PING_EMOJIS;
  return available[Math.floor(Math.random() * available.length)];
}

async function respondToPing(from, socket, context) {
  const startedAt = Number(context?.receivedAt);
  const elapsed = Number.isFinite(startedAt) && startedAt > 0
    ? Math.max(0, performance.now() - startedAt)
    : 0;
  const ownerName = String(context?.config?.OWNER_NAME ?? context?.ownerName ?? "Not configured").trim();
  const firstEmoji = pickPingEmoji();
  const secondEmoji = pickPingEmoji(firstEmoji);
  const text = `𝓟𝓸𝓷𝓰 ${firstEmoji} ${elapsed.toFixed(2)} 𝓶𝓼
𝓞𝔀𝓷𝓮𝓻: ${toCursive(ownerName)} ${secondEmoji}`;
  await socket.sendMessage(from, { text }, { quoted: context?.mek });
}

module.exports = { PING_EMOJIS, respondToPing, toCursive };
