const PING_EMOJIS = ["💜", "🔥", "⚡", "🌟", "✨", "💫"];
const pickPingEmoji = () => PING_EMOJIS[Math.floor(Math.random() * PING_EMOJIS.length)];

async function respondToPing(from, socket, context) {
  const startedAt = Number(context?.receivedAt);
  const elapsed = Number.isFinite(startedAt) && startedAt > 0
    ? Math.max(0, performance.now() - startedAt)
    : 0;
  const ownerName = String(context?.config?.OWNER_NAME || "Not configured").trim();
  const text = `𝓟𝓸𝓷𝓰 ${pickPingEmoji()} ${elapsed.toFixed(2)} 𝓶𝓼
𝓞𝔀𝓷𝓮𝓻: ${ownerName} ${pickPingEmoji()}`;
  await socket.sendMessage(from, { text }, { quoted: context?.mek });
}

module.exports = { respondToPing };
