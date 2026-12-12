#!/usr/bin/env node
/**
 * Refresh the cached admin login URL for draft measurement runs.
 *
 * The login_url is one-time (consumed on first open; getAdminLoginUrl now
 * deletes the cache on handout), so every verify-compare run against a
 * draft target needs a freshly exchanged URL. This script exchanges a
 * Novamira create-admin-access-link token pair (ACCESS_TOKEN /
 * ACCESS_NONCE env vars, valid ~10 min) via lib/admin-session.mjs and
 * writes the project cache - the URL itself is never printed.
 *
 * Usage:
 *   ACCESS_TOKEN=... ACCESS_NONCE=... node refresh-admin-session.mjs \
 *     --project <projectDir> [--origin https://hcm.local]
 * Exit: 0 refreshed | 2 input/env error
 */
import {exchangeAdminLogin, writeSession} from './lib/admin-session.mjs';

const argv = process.argv.slice(2);
const opt = (name, dflt = null) => { const i = argv.indexOf('--' + name); return i >= 0 && argv[i + 1] ? argv[i + 1] : dflt; };
const projectDir = opt('project');
const origin = opt('origin', 'https://hcm.local');
if (!projectDir) throw new Error('Usage: node refresh-admin-session.mjs --project <projectDir> [--origin <url>] (ACCESS_TOKEN/ACCESS_NONCE env required)');
const token = process.env.ACCESS_TOKEN;
const nonce = process.env.ACCESS_NONCE;
if (!token || !nonce) {
  console.error('[refresh-admin-session] ACCESS_TOKEN/ACCESS_NONCE env missing - create a link via novamira/create-admin-access-link (expires_in 600) and export its token/nonce first.');
  process.exit(2);
}
process.env.NODE_TLS_REJECT_UNAUTHORIZED = process.env.NODE_TLS_REJECT_UNAUTHORIZED || '0';
const loginUrl = await exchangeAdminLogin(origin, token, nonce);
const entry = writeSession(projectDir, loginUrl);
console.log(`[refresh-admin-session] cache refreshed for ${projectDir} (valid ~${Math.round((entry.expiresAt - Date.now()) / 60000)} min, url not printed)`);
