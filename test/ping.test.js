const test = require('node:test');
const assert = require('node:assert/strict');
const { PING_EMOJIS, respondToPing, toCursive } = require('../mayel/ping');

test('.ping uses cursive text, converts the configured owner name, and selects from the expanded emoji pool', async () => {
  const calls = [];
  const socket = { sendMessage: async (...args) => calls.push(args) };
  const message = { key: { id: 'fixture' } };

  await respondToPing('123@s.whatsapp.net', socket, {
    mek: message,
    receivedAt: performance.now(),
    config: { OWNER_NAME: 'DEV-HAYWHY' },
  });

  const text = calls[0][1].text;
  assert.match(text, /^𝓟𝓸𝓷𝓰 \S+ \d+\.\d{2} 𝓶𝓼\n𝓞𝔀𝓷𝓮𝓻: 𝓓𝓔𝓥-𝓗𝓐𝓨𝓦𝓗𝓨 \S+$/u);
  assert.ok(PING_EMOJIS.length >= 80);
  assert.ok(PING_EMOJIS.includes('🇳🇬'));
  assert.ok(PING_EMOJIS.includes('🇺🇸'));
  assert.ok(PING_EMOJIS.includes('🤖'));
  assert.ok(PING_EMOJIS.includes('👾'));
  assert.deepEqual(calls[0][2], { quoted: message });
});

test('toCursive normalizes already-styled owner names and preserves symbols and emoji', () => {
  assert.equal(
    toCursive('‎⁨👾𝒟𝐸𝒱-𝐻𝒜𝒴𝒲𝐻𝒴🤖⁩'),
    '‎⁨👾𝓓𝓔𝓥-𝓗𝓐𝓨𝓦𝓗𝓨🤖⁩',
  );
  assert.equal(toCursive('HAYWHY-MDX 👾'), '𝓗𝓐𝓨𝓦𝓗𝓨-𝓜𝓓𝓧 👾');
});
