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
  return [participant?.id, participant?.pn, participant?.lid, participant?.phoneNumber]
    .map(normalizeParticipantJid)
    .filter(Boolean);
}

function isGroupAdmin(participants, identityCandidates) {
  if (!Array.isArray(participants) || !Array.isArray(identityCandidates)) return false;

  const identities = new Set(identityCandidates.map(normalizeParticipantJid).filter(Boolean));
  if (identities.size === 0) return false;

  return participants.some((participant) => {
    const role = String(participant?.admin || "").toLowerCase();
    return ADMIN_ROLES.has(role) && participantJids(participant).some((jid) => identities.has(jid));
  });
}

module.exports = { isGroupAdmin, normalizeParticipantJid };
