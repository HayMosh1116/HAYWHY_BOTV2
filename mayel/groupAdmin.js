const ADMIN_ROLES = new Set(["admin", "superadmin"]);

function normalizeParticipantJid(value) {
  if (typeof value !== "string" && typeof value !== "number") return "";
  let raw = String(value).trim().toLowerCase();
  if (!raw) return "";

  // Baileys JIDs can include a device suffix or a resource suffix.
  const slash = raw.indexOf("/");
  if (slash >= 0) raw = raw.slice(0, slash);

  const at = raw.lastIndexOf("@");
  let user = at >= 0 ? raw.slice(0, at) : raw;
  let server = at >= 0 ? raw.slice(at + 1) : "s.whatsapp.net";
  const colon = user.indexOf(":");
  if (colon >= 0) user = user.slice(0, colon);

  // phoneNumber may be supplied as bare digits; normalize it to a PN JID.
  if (server === "s.whatsapp.net" || server === "c.us") {
    user = user.replace(/\D/g, "");
    server = "s.whatsapp.net";
  }

  return user && server ? `${user}@${server}` : "";
}

function participantJids(participant) {
  return [participant?.id, participant?.jid, participant?.pn, participant?.lid, participant?.phoneNumber]
    .map(normalizeParticipantJid)
    .filter(Boolean);
}

// Collect every identity Baileys may expose for the connected bot account.
// The socket user and auth credentials can expose different PN/LID aliases.
function getBotIdentityCandidates(socket) {
  const user = socket?.user || {};
  const me = socket?.authState?.creds?.me || socket?.creds?.me || {};
  return [...new Set([
    user.id, user.lid, user.phoneNumber, user.jid,
    me.id, me.lid, me.phoneNumber, me.jid,
  ].filter((value) => value !== undefined && value !== null && String(value).trim()))];
}

// Returns the matched participant's actual role, or null when no identity matches.
function getGroupAdminRole(participants, identityCandidates) {
  if (!Array.isArray(participants) || !Array.isArray(identityCandidates)) return null;

  const identities = new Set(identityCandidates.map(normalizeParticipantJid).filter(Boolean));
  if (identities.size === 0) return null;

  // Check every matching metadata record. WhatsApp can expose PN and LID
  // aliases in separate fields/records, so the first match is not always
  // the record carrying the participant's admin role.
  const roles = participants
    .filter((participant) => participantJids(participant).some((jid) => identities.has(jid)))
    .map((participant) => String(participant?.admin || "").toLowerCase());

  if (roles.includes("superadmin")) return "superadmin";
  return roles.includes("admin") ? "admin" : null;
}

function isGroupAdmin(participants, identityCandidates) {
  return Boolean(getGroupAdminRole(participants, identityCandidates));
}

module.exports = {
  isGroupAdmin,
  getGroupAdminRole,
  getBotIdentityCandidates,
  normalizeParticipantJid,
};
