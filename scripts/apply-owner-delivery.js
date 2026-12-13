#!/usr/bin/env node
'use strict';

// Adds the owner-delivery fix to this repo with two tiny edits, without replacing whole files:
//   1. index.js: one require line after `const config = require("./config");`
//   2. index.js: one line after `Prince = princeConnect(princeSock);`  ->  installOwnerDelivery(Prince);
//   3. package.json: adds test/ownerDelivery.test.js to the "test" script.
// Safe to run twice. If an anchor line is not found, NOTHING is written and the exact lines to
// add by hand are printed.
//
// Usage (from the repo root):   node scripts/apply-owner-delivery.js [--dry-run]

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const dryRun = process.argv.includes('--dry-run');
const indexPath = path.join(root, 'index.js');
const packagePath = path.join(root, 'package.json');
const modulePath = path.join(root, 'mayel', 'ownerDelivery.js');

const REQUIRE_LINE = 'const { installOwnerDelivery } = require("./mayel/ownerDelivery");';
const INSTALL_LINE = 'installOwnerDelivery(Prince);';
const TEST_FILE = 'test/ownerDelivery.test.js';

function fail(message) {
  console.error(`\nNOT APPLIED: ${message}\n`);
  console.error('Nothing was changed. To add it by hand:');
  console.error(`  1. In index.js, after the line  const config = require("./config");  add:\n       ${REQUIRE_LINE}`);
  console.error(`  2. In index.js, right after the line  Prince = princeConnect(princeSock);  add:\n       ${INSTALL_LINE}`);
  console.error(`  3. In package.json, add ${TEST_FILE} to the "test" script.`);
  process.exit(1);
}

if (!fs.existsSync(modulePath)) fail('mayel/ownerDelivery.js is missing. Copy it into the mayel folder first.');
if (!fs.existsSync(indexPath)) fail('index.js was not found. Run this from the repo root.');

let index = fs.readFileSync(indexPath, 'utf8');
const changes = [];

if (!index.includes('installOwnerDelivery')) {
  const requireAnchor = /^const config = require\("\.\/config"\);[^\n]*\n/m;
  const installAnchor = /^([ \t]*)Prince = princeConnect\(princeSock\);[^\n]*\n/m;
  if (!requireAnchor.test(index)) fail('could not find the line  const config = require("./config");  in index.js.');
  if (!installAnchor.test(index)) fail('could not find the line  Prince = princeConnect(princeSock);  in index.js.');
  index = index.replace(requireAnchor, (line) => `${line}${REQUIRE_LINE}\n`);
  index = index.replace(installAnchor, (line, indent) => `${line}${indent}// Messages to your own number: use the LID address, rebuild a missing session, queue and retry.\n${indent}${INSTALL_LINE}\n`);
  changes.push('index.js: added the require line and installOwnerDelivery(Prince)');
} else {
  console.log('index.js already has the owner delivery fix, skipping.');
}

let pkgText = fs.readFileSync(packagePath, 'utf8');
const pkg = JSON.parse(pkgText);
let pkgChanged = false;
if (pkg.scripts && typeof pkg.scripts.test === 'string' && !pkg.scripts.test.includes(TEST_FILE)) {
  pkg.scripts.test = `${pkg.scripts.test} ${TEST_FILE}`;
  pkgChanged = true;
  changes.push(`package.json: added ${TEST_FILE} to the test script`);
}

if (!changes.length) { console.log('Nothing to do.'); process.exit(0); }

// Check the new index.js is valid JavaScript before touching anything.
const probe = path.join(root, '.index.owner-delivery.check.js');
fs.writeFileSync(probe, index);
const check = spawnSync(process.execPath, ['--check', probe], { encoding: 'utf8' });
fs.rmSync(probe, { force: true });
if (check.status !== 0) fail(`the edited index.js did not pass a syntax check: ${check.stderr.trim()}`);

if (dryRun) {
  console.log('Dry run. These changes would be made:');
  changes.forEach((c) => console.log(`  - ${c}`));
  process.exit(0);
}

fs.writeFileSync(indexPath, index);
if (pkgChanged) fs.writeFileSync(packagePath, `${JSON.stringify(pkg, null, 2)}\n`);
console.log('Applied:');
changes.forEach((c) => console.log(`  - ${c}`));
console.log('\nNext: git add -A && git commit -m "Deliver anti-delete alerts to the owner despite missing sessions" && git push');
