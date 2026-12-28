const test = require('node:test');
const assert = require('node:assert/strict');
const { respondToPing, toCursive } = require('../mayel/ping');

test('.ping styles the configured owner name and includes latency and random emojis', async () => {
  const calls = [];
  const socket = { sendMessage: async (...args) => calls.push(args) };
  const message = { key: { id: 'fixture' } };
  await respondToPing('123@s.whatsapp.net', socket, {
    mek: message,
    receivedAt: performance.now(),
    config: { OWNER_NAME: 'Haywhy Dev' },
  });

  const text = calls[0][1].text;
  assert.match(text, /^𝓟𝓸𝓷𝓰 [💜🔥⚡🌟✨💫] \d+\.\d{2} 𝓶𝓼\n𝓞𝔀𝓷𝓮𝓻: 𝓗𝓪𝔂𝔀𝓱𝔂 𝓓𝓮𝓿 [💜🔥⚡🌟✨💫]$/u);
  assert.deepEqual(calls[0][2], { quoted: message });
});

test('toCursive converts the configured fancy owner name into the same cursive font', () => {
  assert.equal(toCursive('‎⁨👾𝒟𝐸𝒱-𝐻𝒜𝒴𝒲𝐻𝒴🤖⁩'), '‎⁨👾𝓓𝓔𝓥-𝓗𝓐𝓨𝓦𝓗𝓨🤖⁩');
});

test('toCursive normalizes existing styled letters and preserves punctuation and emoji', () => {
  assert.equal(toCursive('HAYWHY-MDX 👾 𝒟'), '𝓗𝓐𝓨𝓦𝓗𝓨-𝓜𝓓𝓧 👾 𝓓');
});
