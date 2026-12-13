'use strict';

// Delivery of messages to the bot's OWN number: anti-delete and anti-edit alerts, the startup
// notice, and anything else sent to "Message yourself".
//
// Such a message is encrypted for the owner's phone, so the bot needs an encryption session with
// it. After a re-pair, a redeploy or a restore that session can be missing, and every send to the
// owner then fails with "No sessions" while normal replies to other people keep working.
//
// This module sits in front of the socket's sendMessage and, for the bot's own number only:
//   1. tries the phone-number address, then the LID address of the same account
//      (the session often exists under one of them but not the other),
//   2. rebuilds the encryption session by fetching fresh keys, then tries both again,
//   3. if it still cannot be delivered, queues the message and retries until it works,
//      instead of losing it. Calls never hang and never throw because of a missing session.
// Messages to anyone else pass through untouched.

const SESSION_ERROR = /no sessions?\b|no open session|no session record/i;

const state = {
  queue: [],
  timer: null,
  processing: false,
  current: null, // the latest socket this module is installed on
  lastTotalFailureAt: 0,
  lastWorkingAddress: null,
};

const digitsOf = (jid) => String(jid || '').split('@')[0].split(':')[0].replace(/\D/g, '');
const serverOf = (jid) => String(jid || '').split('@')[1] || '';
const unique = (list) => [...new Set(list.filter(Boolean))];

function ownAddresses(Prince) {
  const user = (Prince && Prince.user) || {};
  const pn = digitsOf(user.id);
  const lid = digitsOf(user.lid);
  return {
    pn: pn ? `${pn}@s.whatsapp.net` : null,
    lid: lid ? `${lid}@lid` : null,
  };
}

function isOwnJid(Prince, jid) {
  const server = serverOf(jid);
  if (server !== 's.whatsapp.net' && server !== 'lid') return false;
  const own = ownAddresses(Prince);
  const digits = digitsOf(jid);
  return Boolean(digits) && (digits === digitsOf(own.pn) || digits === digitsOf(own.lid));
}

function safeRequire(name) {
  try { return require(name); } catch (_) { return null; }
}

function installOwnerDelivery(Prince, options = {}) {
  if (!Prince || typeof Prince.sendMessage !== 'function') return Prince;
  if (Prince.__ownerDeliveryInstalled) return Prince;

  const log = options.log || ((...a) => console.log(...a));
  const warn = options.warn || ((...a) => console.warn(...a));
  const retryEveryMs = options.retryEveryMs ?? 45000;
  const cooldownMs = options.cooldownMs ?? 60000;
  const maxQueue = options.maxQueue ?? 20;
  const maxAttempts = options.maxAttempts ?? 20;
  const raw = Prince.sendMessage.bind(Prince);

  state.current = { Prince, raw, log, warn, library: options.library };

  // Try each address in turn. Only a missing-session error moves on to the next address;
  // any other error (connection closed, rate limit...) is real and is passed on.
  async function tryAddresses(addresses, content, sendOptions) {
    let lastError = null;
    for (const address of addresses) {
      try {
        const result = await raw(address, content, sendOptions);
        return { ok: true, result, address };
      } catch (error) {
        if (!SESSION_ERROR.test(String(error && error.message ? error.message : error))) throw error;
        lastError = error;
      }
    }
    return { ok: false, error: lastError };
  }

  // Fetch fresh encryption keys for these addresses and build the sessions again.
  async function rebuildSessions(addresses) {
    const jids = unique(addresses);
    let rebuilt = false;
    if (typeof Prince.assertSessions === 'function') {
      try {
        await Prince.assertSessions(jids, true);
        rebuilt = true;
      } catch (error) {
        warn(`[OWNER-DM] assertSessions failed: ${error && error.message ? error.message : error}`);
      }
    }
    // Direct key fetch, for library builds without assertSessions or when it did not help.
    try {
      const library = (state.current && state.current.library) || safeRequire('prince-baileys');
      if (typeof Prince.query === 'function' && library && typeof library.parseAndInjectE2ESessions === 'function' && Prince.signalRepository) {
        const node = await Prince.query({
          tag: 'iq',
          attrs: { xmlns: 'encrypt', type: 'get', to: '@s.whatsapp.net' },
          content: [{ tag: 'key', attrs: {}, content: jids.map((jid) => ({ tag: 'user', attrs: { jid } })) }],
        });
        await library.parseAndInjectE2ESessions(node, Prince.signalRepository);
        rebuilt = true;
      }
    } catch (error) {
      warn(`[OWNER-DM] direct key fetch failed: ${error && error.message ? error.message : error}`);
    }
    return rebuilt;
  }

  function enqueue(jid, content, sendOptions) {
    if (state.queue.length >= maxQueue) {
      state.queue.shift();
      warn('[OWNER-DM] The waiting list is full; the oldest message to you was dropped.');
    }
    state.queue.push({ jid, content, sendOptions, attempts: 0, queuedAt: Date.now() });
    log(`[OWNER-DM] No encryption session with your own phone yet. The message is queued and retried every ${Math.round(retryEveryMs / 1000)}s (${state.queue.length} waiting).`);
    startTimer();
    return undefined;
  }

  function startTimer() {
    if (state.timer) return;
    state.timer = setInterval(() => { processQueue().catch(() => {}); }, retryEveryMs);
    if (state.timer.unref) state.timer.unref();
  }

  function stopTimer() {
    if (state.timer) { clearInterval(state.timer); state.timer = null; }
  }

  async function processQueue() {
    if (state.processing) return;
    const ctx = state.current;
    if (!ctx || !state.queue.length) { if (!state.queue.length) stopTimer(); return; }
    state.processing = true;
    try {
      let rebuiltThisRound = false;
      while (state.queue.length) {
        const item = state.queue[0];
        const own = ownAddresses(ctx.Prince);
        const addresses = unique([item.jid, own.pn, own.lid]);
        let outcome;
        try {
          outcome = await tryAddresses(addresses, item.content, item.sendOptions);
          if (!outcome.ok && !rebuiltThisRound) {
            rebuiltThisRound = true;
            await rebuildSessions(addresses);
            outcome = await tryAddresses(addresses, item.content, item.sendOptions);
          }
        } catch (error) {
          state.queue.shift();
          ctx.warn(`[OWNER-DM] A queued message could not be delivered and was dropped: ${error && error.message ? error.message : error}`);
          continue;
        }
        if (outcome.ok) {
          state.queue.shift();
          state.lastTotalFailureAt = 0;
          ctx.log(`[OWNER-DM] A queued message was delivered (${state.queue.length} still waiting).`);
          continue;
        }
        item.attempts += 1;
        if (item.attempts >= maxAttempts) {
          state.queue.shift();
          ctx.warn('[OWNER-DM] A message to you could not be delivered after many tries and was dropped.');
          continue;
        }
        break; // still no session: wait for the next round
      }
      if (!state.queue.length) stopTimer();
    } finally {
      state.processing = false;
    }
  }

  Prince.sendMessage = async (jid, content, sendOptions) => {
    if (!isOwnJid(Prince, jid)) return raw(jid, content, sendOptions);

    const own = ownAddresses(Prince);
    const addresses = unique([jid, own.pn, own.lid]);

    // A recent total failure: do not make every alert wait through the same slow retries.
    if (state.lastTotalFailureAt && Date.now() - state.lastTotalFailureAt < cooldownMs) {
      return enqueue(jid, content, sendOptions);
    }

    let outcome = await tryAddresses(addresses, content, sendOptions);
    if (!outcome.ok) {
      log('[OWNER-DM] No Signal session for your phone; rebuilding it and trying again.');
      await rebuildSessions(addresses);
      outcome = await tryAddresses(addresses, content, sendOptions);
    }
    if (outcome.ok) {
      state.lastTotalFailureAt = 0;
      if (outcome.address !== state.lastWorkingAddress) {
        state.lastWorkingAddress = outcome.address;
        if (outcome.address !== jid) log(`[OWNER-DM] Delivered to you using the ${serverOf(outcome.address) === 'lid' ? 'LID' : 'phone-number'} address.`);
      }
      return outcome.result;
    }
    state.lastTotalFailureAt = Date.now();
    return enqueue(jid, content, sendOptions);
  };

  Prince.flushOwnerQueue = () => processQueue();
  Prince.ownerDeliveryStatus = () => ({ queued: state.queue.length, lastTotalFailureAt: state.lastTotalFailureAt });
  Prince.__ownerDeliveryInstalled = true;
  return Prince;
}

function resetOwnerDeliveryForTests() {
  if (state.timer) clearInterval(state.timer);
  Object.assign(state, { queue: [], timer: null, processing: false, current: null, lastTotalFailureAt: 0, lastWorkingAddress: null });
}

module.exports = { installOwnerDelivery, isOwnJid, ownAddresses, resetOwnerDeliveryForTests, SESSION_ERROR };
