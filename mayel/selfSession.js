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
//
// Important: prince-baileys' assertSessions() keeps a process-wide "dead devices" list and adds a
// device to it for good after ONE failed key fetch. After that it silently does nothing, so this
// module fetches the keys itself (a direct "encrypt" query) and reports what WhatsApp answered.
// Everything is best effort: it never throws and never blocks message handling.

const SESSION_ERROR = /no sessions?\b|no open session|no session record/i;

const digitsOf = (jid) => String(jid || '').split('@')[0].split(':')[0].replace(/\D/g, '');
const serverOf = (jid) => String(jid || '').split('@')[1] || '';
const isPrimaryDevice = (jid) => !String(jid || '').split('@')[0].includes(':');
const maskJid = (jid) => { const d = digitsOf(jid); return d ? `***${d.slice(-4)}${serverOf(jid) === 'lid' ? ' (LID)' : ''}` : 'unknown'; };
const errText = (error) => String(error && error.message ? error.message : error);

function safeRequire(name) {
  try { return require(name); } catch (_) { return null; }
}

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

// Point the <user jid="..."> entries of a key-fetch answer at a different address.
function relabelUsers(node, jid) {
  const list = Array.isArray(node && node.content) ? node.content.find((c) => c && c.tag === 'list') : null;
  for (const user of (list && Array.isArray(list.content)) ? list.content : []) {
    if (user && user.tag === 'user') user.attrs = { ...user.attrs, jid };
  }
}

function installSelfSession(Prince, options = {}) {
  if (!Prince) return Prince;
  if (Prince.__selfSessionInstalled) return Prince;

  const log = options.log || ((...a) => console.log(...a));
  const warn = options.warn || ((...a) => console.warn(...a));
  const startDelayMs = options.startDelayMs ?? 6000;
  const checkEveryMs = options.checkEveryMs ?? 5 * 60000;
  const cooldownMs = options.cooldownMs ?? 30000;
  const timeoutMs = options.timeoutMs ?? 8000;
  const warnEveryMs = options.warnEveryMs ?? 30 * 60000;

  let stopped = false;
  let repairing = null;
  let lastRepairAt = 0;
  const warnedAt = {};
  const timers = new Set();

  function warnOnce(key, message) {
    if (warnedAt[key] && Date.now() - warnedAt[key] < warnEveryMs) return;
    warnedAt[key] = Date.now();
    warn(message);
  }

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

  // Ask WhatsApp for the phone's keys ourselves and build the session from them.
  // keysFor: the address we ask about; storeAs: the address the session is saved under.
  async function fetchKeys(keysFor, storeAs) {
    const library = options.library || safeRequire('prince-baileys');
    if (!library || typeof library.parseAndInjectE2ESessions !== 'function' || typeof Prince.query !== 'function' || !Prince.signalRepository) {
      throw new Error('direct key fetch is not available in this library version');
    }
    const node = await withTimeout(Prince.query({
      tag: 'iq',
      attrs: { xmlns: 'encrypt', type: 'get', to: '@s.whatsapp.net' },
      content: [{ tag: 'key', attrs: {}, content: [{ tag: 'user', attrs: { jid: keysFor } }] }],
    }), timeoutMs);
    if (storeAs && storeAs !== keysFor) relabelUsers(node, storeAs);
    await library.parseAndInjectE2ESessions(node, Prince.signalRepository);
  }

  // Rebuild the session for ONE address. Returns { ok, how, errors }.
  async function rebuildOne(jid) {
    const errors = [];
    // 1. the library's own helper (instant no-op if it once failed on this device)
    if (typeof Prince.assertSessions === 'function') {
      try {
        if (await withTimeout(Prince.assertSessions([jid], true), timeoutMs)) return { ok: true, how: 'library', errors };
      } catch (error) {
        errors.push(`library: ${errText(error)}`);
      }
    }
    // 2. fetch the keys directly
    try {
      await fetchKeys(jid, jid);
      return { ok: true, how: 'direct key fetch', errors };
    } catch (error) {
      errors.push(`direct: ${errText(error)}`);
    }
    // 3. WhatsApp may only hand out keys under the LID address: ask there, save under this address
    const own = ownJids();
    if (serverOf(jid) === 's.whatsapp.net' && own.lid && digitsOf(jid) === digitsOf(own.pn)) {
      try {
        await fetchKeys(own.lid, jid);
        return { ok: true, how: 'LID address', errors };
      } catch (error) {
        errors.push(`LID: ${errText(error)}`);
      }
    }
    return { ok: false, how: null, errors };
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
        const result = await rebuildOne(jid);
        if (result.ok) {
          built = true;
          log(`[SELF-SESSION] Rebuilt the encryption session with your own phone via ${result.how}${reason ? ` (${reason})` : ''}.`);
        } else {
          warnOnce(`fail|${jid}`, `[SELF-SESSION] Could not rebuild the session with ${maskJid(jid)}: ${result.errors.join(' | ') || 'no answer'}`);
        }
      }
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
        if (!target || !SESSION_ERROR.test(errText(error))) throw error;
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
