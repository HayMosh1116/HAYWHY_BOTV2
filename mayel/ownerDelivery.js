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

const REFUSED = /bad-request|forbidden|not-acceptable|item-not-found|not-authorized/i;

const state = {
  queue: [],
  timer: null,
  processing: false,
  current: null, // the latest socket this module is installed on
  lastTotalFailureAt: 0,
  lastWorkingAddress: null,
  blockedUntil: {}, // address -> time until which WhatsApp's refusal is respected
  loggedAt: {},     // problem -> last time it was logged (keeps the log readable)
  backoffMs: 0,
  nextAttemptAt: 0,
  hintedAt: 0,
};

const maskJid = (jid) => { const d = String(jid || '').split('@')[0].split(':')[0].replace(/\D/g, ''); return d ? `***${d.slice(-4)}${String(jid).includes('@lid') ? ' (LID)' : ''}` : 'unknown'; };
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
  const maxBackoffMs = options.maxBackoffMs ?? 15 * 60000;
  const blockMs = options.blockMs ?? 30 * 60000;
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

  function noteFailure(address, what, error) {
    const text = String(error && error.message ? error.message : error);
    const refused = REFUSED.test(text);
    if (refused) state.blockedUntil[address] = Date.now() + blockMs;
    const key = `${address}|${what}`;
    if (!state.loggedAt[key] || Date.now() - state.loggedAt[key] > 10 * 60000) {
      state.loggedAt[key] = Date.now();
      warn(`[OWNER-DM] ${what} for ${maskJid(address)} failed: ${text}${refused ? ` (WhatsApp refused; not asking again for ${Math.round(blockMs / 60000)} minutes)` : ''}`);
    }
  }

  // Fetch fresh encryption keys, ONE address at a time, and build the session again.
  // An address WhatsApp refused is left alone for a while instead of being asked over and over.
  async function rebuildSessions(addresses) {
    const candidates = unique(addresses).filter((a) => !(state.blockedUntil[a] > Date.now()));
    let rebuilt = false;
    for (const address of candidates) {
      if (typeof Prince.assertSessions === 'function') {
        try {
          await Prince.assertSessions([address], true);
          rebuilt = true;
        } catch (error) {
          noteFailure(address, 'assertSessions', error);
          if (state.blockedUntil[address] > Date.now()) continue;
        }
      }
      try {
        const library = (state.current && state.current.library) || safeRequire('prince-baileys');
        if (typeof Prince.query === 'function' && library && typeof library.parseAndInjectE2ESessions === 'function' && Prince.signalRepository) {
          const node = await Prince.query({
            tag: 'iq',
            attrs: { xmlns: 'encrypt', type: 'get', to: '@s.whatsapp.net' },
            content: [{ tag: 'key', attrs: {}, content: [{ tag: 'user', attrs: { jid: address } }] }],
          });
          await library.parseAndInjectE2ESessions(node, Prince.signalRepository);
          rebuilt = true;
        }
      } catch (error) {
        noteFailure(address, 'key fetch', error);
      }
    }
    return rebuilt;
  }

  function enqueue(jid, content, sendOptions) {
    if (state.queue.length >= maxQueue) {
      state.queue.shift();
      warn('[OWNER-DM] The waiting list is full; the oldest message to you was dropped.');
    }
    state.queue.push({ jid, content, sendOptions, attempts: 0, queuedAt: Date.now() });
    log(`[OWNER-DM] No encryption session with your own phone yet. The message is queued and retried, slower each time (${state.queue.length} waiting).`);
    if (!state.hintedAt || Date.now() - state.hintedAt > 30 * 60000) {
      state.hintedAt = Date.now();
      log('[OWNER-DM] If this keeps happening, WhatsApp is not giving the bot a way to rebuild the session. Pair the bot again (QR) so it gets a fresh session with your phone.');
    }
    if (!state.nextAttemptAt) state.nextAttemptAt = Date.now() + retryEveryMs;
    startTimer();
    return undefined;
  }

  function startTimer() {
    if (state.timer) return;
    state.timer = setInterval(() => { processQueue(false).catch(() => {}); }, Math.max(1, Math.min(retryEveryMs, 15000)));
    if (state.timer.unref) state.timer.unref();
  }

  function stopTimer() {
    if (state.timer) { clearInterval(state.timer); state.timer = null; }
  }

  async function processQueue(force = false) {
    if (state.processing) return;
    const ctx = state.current;
    if (!ctx || !state.queue.length) { if (!state.queue.length) stopTimer(); return; }
    if (!force && Date.now() < state.nextAttemptAt) return; // still backing off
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
          state.backoffMs = 0;
          state.nextAttemptAt = 0;
          ctx.log(`[OWNER-DM] A queued message was delivered (${state.queue.length} still waiting).`);
          continue;
        }
        item.attempts += 1;
        if (item.attempts >= maxAttempts) {
          state.queue.shift();
          ctx.warn('[OWNER-DM] A message to you could not be delivered after many tries and was dropped.');
          continue;
        }
        // still no session: wait longer before the next round (45 s, 90 s, 3 min ... up to 15 min)
        state.backoffMs = Math.min(Math.max(retryEveryMs, (state.backoffMs || retryEveryMs) * 2), maxBackoffMs);
        state.nextAttemptAt = Date.now() + state.backoffMs;
        break;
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

  Prince.flushOwnerQueue = () => processQueue(true);
  Prince.ownerDeliveryStatus = () => ({ queued: state.queue.length, lastTotalFailureAt: state.lastTotalFailureAt, backoffMs: state.backoffMs });
  Prince.__ownerDeliveryInstalled = true;
  return Prince;
}

function resetOwnerDeliveryForTests() {
  if (state.timer) clearInterval(state.timer);
  Object.assign(state, { queue: [], timer: null, processing: false, current: null, lastTotalFailureAt: 0, lastWorkingAddress: null, blockedUntil: {}, loggedAt: {}, backoffMs: 0, nextAttemptAt: 0, hintedAt: 0 });
}

module.exports = { installOwnerDelivery, isOwnJid, ownAddresses, resetOwnerDeliveryForTests, SESSION_ERROR };
