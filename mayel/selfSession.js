'use strict';

// Keeps a working encryption session with the bot's OWN phone.
//
// Why this exists: WhatsApp does not deliver view-once media to linked devices. It sends an
// "unavailable" placeholder, and the library then asks your phone to resend the message. That
// request is encrypted for your phone, so it needs a session with your phone (address
// "<your number>.0"). Right after pairing, a restart or a restore that session may not exist,
// and the library throws "No sessions" (and the view-once is lost) without ever trying to
// build one. This module builds it:
//   1. a few seconds after the connection opens, and every few minutes after that, if missing,
//   2. instantly, if an encryption for your own phone fails with "No sessions" (it rebuilds the
//      session and retries that one send, so even the very first view-once can be recovered).
// Everything is best effort: it never throws and never blocks message handling.

const SESSION_ERROR = /no sessions?\b|no open session|no session record/i;

const digitsOf = (jid) => String(jid || '').split('@')[0].split(':')[0].replace(/\D/g, '');
const serverOf = (jid) => String(jid || '').split('@')[1] || '';
const isPrimaryDevice = (jid) => !String(jid || '').split('@')[0].includes(':');

function withTimeout(promise, ms) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('timed out')), ms);
      if (timer.unref) timer.unref();
    }),
  ]).finally(() => clearTimeout(timer));
}

function installSelfSession(Prince, options = {}) {
  if (!Prince || typeof Prince.assertSessions !== 'function') return Prince;
  if (Prince.__selfSessionInstalled) return Prince;

  const log = options.log || ((...a) => console.log(...a));
  const warn = options.warn || ((...a) => console.warn(...a));
  const startDelayMs = options.startDelayMs ?? 6000;
  const checkEveryMs = options.checkEveryMs ?? 5 * 60000;
  const cooldownMs = options.cooldownMs ?? 30000;
  const timeoutMs = options.timeoutMs ?? 8000;

  let stopped = false;
  let repairing = null;
  let lastRepairAt = 0;
  const timers = new Set();

  function ownJids() {
    const user = Prince.user || {};
    const pn = digitsOf(user.id);
    const lid = digitsOf(user.lid);
    return {
      pn: pn ? `${pn}@s.whatsapp.net` : null,
      lid: lid ? `${lid}@lid` : null,
    };
  }

  // The own-account primary-device address the jid points at, or null if it is someone else.
  function ownPrimaryTarget(jid) {
    if (!jid || !isPrimaryDevice(jid)) return null;
    const own = ownJids();
    const digits = digitsOf(jid);
    const server = serverOf(jid);
    if (own.pn && server === 's.whatsapp.net' && digits === digitsOf(own.pn)) return own.pn;
    if (own.lid && server === 'lid' && digits === digitsOf(own.lid)) return own.lid;
    return null;
  }

  async function hasSession(jid) {
    try {
      const keys = Prince.authState && Prince.authState.keys;
      const repo = Prince.signalRepository;
      if (!keys || typeof keys.get !== 'function') return null;
      const address = repo && typeof repo.jidToSignalProtocolAddress === 'function'
        ? repo.jidToSignalProtocolAddress(jid)
        : `${digitsOf(jid)}.0`;
      const found = await keys.get('session', [address]);
      return Boolean(found && found[address]);
    } catch (_) {
      return null; // unknown
    }
  }

  // Build a fresh session with the owner's phone. force=true rebuilds even if one is stored.
  async function ensureOwnPhoneSession({ force = false, reason = '', jids } = {}) {
    if (stopped) return false;
    const own = ownJids();
    const targets = (jids && jids.length ? jids : [own.pn]).filter(Boolean);
    if (!targets.length) return false;
    if (repairing) return repairing;
    if (!force) {
      let allPresent = true;
      for (const jid of targets) if ((await hasSession(jid)) !== true) allPresent = false;
      if (allPresent) return true;
      if (Date.now() - lastRepairAt < cooldownMs) return false;
    }
    repairing = (async () => {
      lastRepairAt = Date.now();
      let built = false;
      for (const jid of targets) {
        try {
          await withTimeout(Prince.assertSessions([jid], true), timeoutMs);
          built = true;
        } catch (error) {
          warn(`[SELF-SESSION] Could not rebuild the session with your own phone: ${error && error.message ? error.message : error}`);
        }
      }
      if (built) log(`[SELF-SESSION] Rebuilt the encryption session with your own phone${reason ? ` (${reason})` : ''}.`);
      return built;
    })().finally(() => { repairing = null; });
    return repairing;
  }

  // Self-heal: when encrypting for your own phone fails with "No sessions", rebuild and retry once.
  const repo = Prince.signalRepository;
  if (repo && typeof repo.encryptMessage === 'function' && !repo.__selfSessionWrapped) {
    const original = repo.encryptMessage.bind(repo);
    repo.encryptMessage = async (args) => {
      try {
        return await original(args);
      } catch (error) {
        const target = ownPrimaryTarget(args && args.jid);
        if (!target || !SESSION_ERROR.test(String(error && error.message ? error.message : error))) throw error;
        log('[SELF-SESSION] No session with your own phone while sending to it; rebuilding and retrying once.');
        const built = await ensureOwnPhoneSession({ force: true, reason: 'send failed', jids: [target] });
        if (!built) throw error;
        return original(args);
      }
    };
    repo.__selfSessionWrapped = true;
  }

  function schedule(fn, ms, repeat) {
    const timer = repeat ? setInterval(fn, ms) : setTimeout(fn, ms);
    if (timer.unref) timer.unref();
    timers.add(timer);
    return timer;
  }

  function stop() {
    stopped = true;
    for (const timer of timers) { clearTimeout(timer); clearInterval(timer); }
    timers.clear();
  }

  if (Prince.ev && typeof Prince.ev.on === 'function') {
    Prince.ev.on('connection.update', (update) => {
      if (!update) return;
      if (update.connection === 'open' && !stopped) {
        schedule(() => { ensureOwnPhoneSession({ reason: 'after connecting' }).catch(() => {}); }, startDelayMs, false);
      }
      if (update.connection === 'close') stop();
    });
  }
  schedule(() => { ensureOwnPhoneSession({ reason: 'periodic check' }).catch(() => {}); }, checkEveryMs, true);

  Prince.ensureOwnPhoneSession = ensureOwnPhoneSession;
  Prince.__stopSelfSession = stop;
  Prince.__selfSessionInstalled = true;
  return Prince;
}

module.exports = { installSelfSession, SESSION_ERROR };
