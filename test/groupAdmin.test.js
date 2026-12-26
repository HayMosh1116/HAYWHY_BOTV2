const test = require("node:test");
const assert = require("node:assert/strict");
const { isGroupAdmin, normalizeParticipantJid } = require("../mayel/groupAdmin");

test("recognizes an admin bot when WhatsApp metadata exposes its LID and PN separately", () => {
  const participants = [
    {
      id: "73124567890123@lid",
      pn: "2348012345678:17@s.whatsapp.net",
      admin: "admin",
    },
  ];

  assert.equal(isGroupAdmin(participants, ["73124567890123:4@lid"]), true);
});

test("recognizes bot admin rights by the phone-number alias and handles superadmins", () => {
  const participants = [
    {
      id: "73124567890123@lid",
      phoneNumber: "+234 801 234 5678",
      admin: "superadmin",
    },
  ];

  assert.equal(isGroupAdmin(participants, ["2348012345678@s.whatsapp.net"]), true);
});

test("normalizes device and resource suffixes without conflating different accounts", () => {
  assert.equal(
    normalizeParticipantJid("2348012345678:17@s.whatsapp.net/device"),
    "2348012345678@s.whatsapp.net",
  );
  assert.equal(
    isGroupAdmin(
      [{ id: "2348012345678:3@s.whatsapp.net", admin: "admin" }],
      ["2348012345678@s.whatsapp.net"],
    ),
    true,
  );
  assert.equal(
    isGroupAdmin(
      [{ id: "2348012345678@s.whatsapp.net", admin: "admin" }],
      ["2348099999999@s.whatsapp.net"],
    ),
    false,
  );
});

test("does not grant admin status to ordinary members or when metadata is unavailable", () => {
  assert.equal(
    isGroupAdmin([{ id: "2348012345678@s.whatsapp.net", admin: null }], ["2348012345678@s.whatsapp.net"]),
    false,
  );
  assert.equal(isGroupAdmin(null, ["2348012345678@s.whatsapp.net"]), false);
  assert.equal(isGroupAdmin([{ id: "2348012345678@s.whatsapp.net", admin: "admin" }], []), false);
});


test("matches the sender across PN, LID, and device-qualified JID variants", () => {
  const participants = [
    {
      id: "73124567890123@lid",
      pn: "2348012345678:17@s.whatsapp.net",
      admin: "admin",
    },
  ];

  const { getGroupAdminRole } = require("../mayel/groupAdmin");
  assert.equal(getGroupAdminRole(participants, [
    "73124567890123:4@lid",
    "2348012345678:2@s.whatsapp.net",
  ]), "admin");
  assert.equal(getGroupAdminRole(participants, ["2348099999999@s.whatsapp.net"]), null);
});


test("collects bot PN and LID identities from the live socket and auth credentials", () => {
  const { getBotIdentityCandidates } = require("../mayel/groupAdmin");
  const candidates = getBotIdentityCandidates({
    user: { id: "2348012345678:17@s.whatsapp.net", lid: "73124567890123@lid" },
    authState: { creds: { me: { id: "2348012345678@s.whatsapp.net", lid: "73124567890123@lid" } } },
  });
  assert.deepEqual(candidates, [
    "2348012345678:17@s.whatsapp.net",
    "73124567890123@lid",
    "2348012345678@s.whatsapp.net",
  ]);
});

test("recognizes admin role when matching PN and LID aliases appear in separate records", () => {
  const { getGroupAdminRole } = require("../mayel/groupAdmin");
  assert.equal(getGroupAdminRole([
    { id: "73124567890123@lid" },
    { pn: "2348012345678@s.whatsapp.net", admin: "admin" },
  ], ["73124567890123@lid", "2348012345678@s.whatsapp.net"]), "admin");
});
