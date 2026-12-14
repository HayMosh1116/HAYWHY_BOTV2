const test = require('node:test');
const assert = require('node:assert/strict');
const { installOwnerDelivery, isOwnJid, resetOwnerDeliveryForTests } = require('../mayel/ownerDelivery');

const PN = '2349117056032@s.whatsapp.net';
const LID = '9988776655@lid';
const noSession = () => { const e = new Error('No sessions'); e.name = 'SessionError'; return e; };
const quiet = { log() {}, warn() {} };
const FAST = { retryEveryMs: 15, cooldownMs: 40, ...quiet };

// A fake socket. `works` decides which destination currently succeeds.
function makeSocket({ works = () => true, extra = {} } = {}) {
  const calls = [];
  const socket = {
    user: { id: '2349117056032:7@s.whatsapp.net', lid: '9988776655:7@lid' },
    calls,
    healthy: false,
    async sendMessage(jid, content) {
      calls.push(jid);
      if (!works(jid, socket)) throw noSession();
      return { key: { id: 'sent-to-' + jid } };
    },
    ...extra,
  };
  return socket;
}
const setup = (socket, options = FAST) => { resetOwnerDeliveryForTests(); return installOwnerDelivery(socket, options); };

test('a send to the owner that works is untouched', async () => {
  const s = setup(makeSocket());
  const r = await s.sendMessage(PN, { text: 'hi' });
  assert.equal(r.key.id, 'sent-to-' + PN);
  assert.deepEqual(s.calls, [PN]);
});

test('missing session on the phone-number address: the LID address of the same account is used', async () => {
  const s = setup(makeSocket({ works: (jid) => jid === LID }));
  const r = await s.sendMessage(PN, { text: 'deleted message' });
  assert.equal(r.key.id, 'sent-to-' + LID);
  assert.deepEqual(s.calls, [PN, LID]);
});

test('sessions are rebuilt with assertSessions, then the send works', async () => {
  const asserted = [];
  const s = setup(makeSocket({
    works: (jid, sock) => sock.healthy,
    extra: { assertSessions: async (jids, force) => { asserted.push({ jids, force }); s.healthy = true; } },
  }));
  const r = await s.sendMessage(PN, { text: 'x' });
  assert.ok(r && r.key);
  assert.ok(asserted.length >= 1);
  assert.equal(asserted[0].force, true);
  assert.equal(asserted[0].jids.length, 1, 'one address at a time');
  assert.ok([PN, LID].includes(asserted[0].jids[0]));
});

test('without assertSessions the keys are fetched and injected directly', async () => {
  const injected = [];
  const library = { parseAndInjectE2ESessions: async (node, repo) => { injected.push({ node, repo }); s.healthy = true; } };
  const s = setup(makeSocket({
    works: (jid, sock) => sock.healthy,
    extra: {
      signalRepository: { id: 'repo' },
      query: async (node) => ({ tag: 'iq', asked: node }),
    },
  }), { ...FAST, library });
  const r = await s.sendMessage(PN, { text: 'x' });
  assert.ok(r && r.key);
  assert.ok(injected.length >= 1);
  assert.equal(injected[0].repo.id, 'repo');
  assert.equal(injected[0].node.asked.attrs.xmlns, 'encrypt');
  const asked = injected[0].node.asked.content[0].content.map((u) => u.attrs.jid);
  assert.equal(asked.length, 1, 'one address per request');
  assert.ok([PN, LID].includes(asked[0]));
});

test('nothing works yet: the message is queued (no throw, no hang) and delivered once a session exists', async () => {
  const logs = [];
  const s = setup(makeSocket({ works: (jid, sock) => sock.healthy }), { ...FAST, log: (m) => logs.push(m) });
  const r = await s.sendMessage(PN, { text: 'alert 1' });
  assert.equal(r, undefined, 'the caller is not blocked or failed');
  assert.equal(s.ownerDeliveryStatus().queued, 1);
  assert.ok(logs.some((l) => /queued/.test(l)));
  s.healthy = true;                       // the session now exists
  await s.flushOwnerQueue();
  assert.equal(s.ownerDeliveryStatus().queued, 0);
  assert.ok(logs.some((l) => /queued message was delivered/.test(l)));
});

test('after a total failure, the next alerts are queued at once instead of waiting through slow retries', async () => {
  const s = setup(makeSocket({ works: (jid, sock) => sock.healthy }), { ...FAST, cooldownMs: 5000 });
  await s.sendMessage(PN, { text: 'one' });
  const callsAfterFirst = s.calls.length;
  await s.sendMessage(PN, { text: 'two' });
  await s.sendMessage(PN, { text: 'three' });
  assert.equal(s.calls.length, callsAfterFirst, 'no new attempts during the cooldown');
  assert.equal(s.ownerDeliveryStatus().queued, 3);
  s.healthy = true;
  await s.flushOwnerQueue();
  assert.equal(s.ownerDeliveryStatus().queued, 0, 'all three are delivered, in order');
});

test('a real error (connection closed) is not treated as a session problem', async () => {
  const s = setup(makeSocket({ works: () => { throw new Error('Connection Closed'); } }));
  await assert.rejects(() => s.sendMessage(PN, { text: 'x' }), /Connection Closed/);
  assert.equal(s.ownerDeliveryStatus().queued, 0);
});

test('messages to other people are never touched', async () => {
  const s = setup(makeSocket({ works: () => false }));
  await assert.rejects(() => s.sendMessage('2348000000000@s.whatsapp.net', { text: 'hi' }), /No sessions/);
  assert.equal(s.calls.length, 1, 'no extra attempts, no queue for other people');
  assert.equal(s.ownerDeliveryStatus().queued, 0);
});

test('the waiting list is capped', async () => {
  const warnings = [];
  const s = setup(makeSocket({ works: () => false }), { ...FAST, cooldownMs: 5000, maxQueue: 3, warn: (m) => warnings.push(m) });
  for (let i = 0; i < 6; i++) await s.sendMessage(PN, { text: 'm' + i });
  assert.equal(s.ownerDeliveryStatus().queued, 3);
  assert.ok(warnings.some((w) => /oldest message/.test(w)));
});

test('installing twice does not wrap twice, and own-number detection covers both addresses', async () => {
  const s = setup(makeSocket());
  const first = s.sendMessage;
  installOwnerDelivery(s, FAST);
  assert.equal(s.sendMessage, first);
  assert.equal(isOwnJid(s, PN), true);
  assert.equal(isOwnJid(s, LID), true);
  assert.equal(isOwnJid(s, '2348000000000@s.whatsapp.net'), false);
  assert.equal(isOwnJid(s, '2349117056032@g.us'), false);
});

test('a queued message survives a reconnect (new socket) and is delivered by the new one', async () => {
  const old = setup(makeSocket({ works: () => false }), { ...FAST, cooldownMs: 5000 });
  await old.sendMessage(PN, { text: 'before reconnect' });
  assert.equal(old.ownerDeliveryStatus().queued, 1);
  const fresh = makeSocket({ works: () => true });
  installOwnerDelivery(fresh, FAST);          // same process, new socket
  await fresh.flushOwnerQueue();
  assert.deepEqual(fresh.calls, [PN]);
  assert.equal(fresh.ownerDeliveryStatus().queued, 0);
});

test('WhatsApp refuses the key request (bad-request): it is not asked again and again', async () => {
  let asks = 0; const warnings = [];
  const library = { parseAndInjectE2ESessions: async () => {} };
  const s = setup(makeSocket({
    works: () => false,
    extra: { signalRepository: {}, query: async () => { asks += 1; throw new Error('bad-request'); } },
  }), { ...FAST, cooldownMs: 1, retryEveryMs: 5, library, warn: (m) => warnings.push(m), blockMs: 60000 });
  await s.sendMessage(PN, { text: 'a' });
  const afterFirst = asks;
  assert.ok(afterFirst >= 1 && afterFirst <= 2, 'each address asked once');
  await new Promise((r) => setTimeout(r, 5));
  await s.sendMessage(PN, { text: 'b' });
  await s.flushOwnerQueue();
  await s.flushOwnerQueue();
  assert.equal(asks, afterFirst, 'refused addresses are left alone for the block period');
  assert.ok(warnings.some((w) => /bad-request/.test(w) && /not asking again/.test(w)));
  assert.equal(warnings.filter((w) => /key fetch/.test(w)).length <= 2, true, 'the log is not spammed');
  assert.equal(s.ownerDeliveryStatus().queued, 2, 'nothing is lost');
});

test('the queue backs off after each failed round, and recovers once a session exists', async () => {
  const s = setup(makeSocket({ works: (jid, sock) => sock.healthy }), { ...FAST, retryEveryMs: 10, maxBackoffMs: 80, cooldownMs: 1 });
  await s.sendMessage(PN, { text: 'q' });
  await s.flushOwnerQueue();
  const first = s.ownerDeliveryStatus().backoffMs;
  await s.flushOwnerQueue();
  await s.flushOwnerQueue();
  const later = s.ownerDeliveryStatus().backoffMs;
  assert.ok(later > first, 'waits longer each time');
  assert.ok(later <= 80, 'but never more than the maximum');
  s.healthy = true;
  await s.flushOwnerQueue();
  assert.equal(s.ownerDeliveryStatus().queued, 0);
  assert.equal(s.ownerDeliveryStatus().backoffMs, 0, 'pace resets after success');
});
