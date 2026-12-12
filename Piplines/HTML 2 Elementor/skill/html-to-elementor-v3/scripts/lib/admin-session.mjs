// Wiederverwendbare Admin-Sitzung fuer Mess-Skripte.
//
// Problem (Servora-Lauf): Jeder Messlauf brauchte einen neuen
// create-admin-access-link, der nach einer Stunde ablief und bei
// Timeout-Lauf sofort verbraucht war. Loesung: Die eingetauschte
// login_url wird zusammen mit Ablaufzeit in einer Cache-Datei im
// Projekt gespeichert und wiederverwendet, bis sie ablaeuft.
//
// Ablauf:
//   1. Cache-Datei (Standard: <projectDir>/.admin-session.json) lesen.
//   2. Gueltig und noch nicht abgelaufen -> login_url wiederverwenden.
//      Sie ist one-time, wird aber erst beim Oeffnen verbraucht; fuer
//      mehrere Messungen in einer Sitzung wird sie ueber den Browser-
//      Context geteilt (check-breakpoints.mjs-Muster), nicht mehrfach
//      als URL geoeffnet.
//   3. Abgelaufen oder fehlend -> ACCESS_TOKEN/ACCESS_NONCE aus der
//      Umgebung eintauschen (wie bisher) und Cache schreiben.
//
// Kein Token/Nounce selbst wird gespeichert, nur die fertige login_url
// und ihre Gueltigkeit. Die Datei gehoert ins Projekt (.gitignore),
// nicht ins Git.
import {readFileSync, writeFileSync, existsSync, unlinkSync} from 'node:fs';
import {join} from 'node:path';

export const SESSION_FILE = '.admin-session.json';

export function readSession(projectDir) {
  try {
    const p = join(projectDir, SESSION_FILE);
    if (!existsSync(p)) return null;
    const j = JSON.parse(readFileSync(p, 'utf8'));
    if (!j?.login_url || !j?.expiresAt) return null;
    if (Date.now() > j.expiresAt) return null;
    return j;
  } catch { return null; }
}

export function writeSession(projectDir, loginUrl, expiresInSeconds = 3300) {
  const entry = {login_url: loginUrl, expiresAt: Date.now() + expiresInSeconds * 1000, savedAt: new Date().toISOString()};
  try { writeFileSync(join(projectDir, SESSION_FILE), JSON.stringify(entry, null, 2)); } catch {}
  return entry;
}

export async function exchangeAdminLogin(origin, token, nonce) {
  process.env.NODE_TLS_REJECT_UNAUTHORIZED = process.env.NODE_TLS_REJECT_UNAUTHORIZED || '0';
  const resp = await fetch(origin + '/wp-json/novamira/v1/admin-access', {
    method: 'POST',
    headers: {
      'X-Novamira-Admin-Access-Token': token,
      'X-Novamira-Admin-Access-Nonce': nonce,
    },
  });
  const body = await resp.json().catch(() => ({}));
  const loginUrl = body.login_url || body.url || body.data?.login_url || null;
  if (!loginUrl) throw new Error('Admin-access exchange failed: ' + JSON.stringify(body).slice(0, 300));
  return loginUrl;
}

// Liefert eine gueltige login_url: zuerst Cache, dann Env-Tausch.
// projectDir darf null sein (dann nur Env, kein Cache).
// Consume-on-handout (gen-r41-Befund): die login_url ist one-time und wird
// beim ersten Oeffnen verbraucht. Ein Cache-Treffer in einem spaeteren
// Messlauf oeffnete daher eine tote URL - die Messung lief anonym gegen
// die 404 eines Entwurfs und sah wie ein Render-Fehler der Zielseite aus
// (2072 nach 5332-Lauf, 12.12.2026). Jeder Handout loescht deshalb den
// Cache-Eintrag; der naechste Lauf tauscht frisch (Env) oder meldet ehrlich
// source 'none' statt still mit toter URL zu messen. Mehrfachnutzung pro
// Lauf bleibt Sache des aufrufenden Browser-Contexts (geteilter Context),
// nicht der URL.
export async function getAdminLoginUrl({origin, projectDir}) {
  const consumeCache = () => {
    if (!projectDir) return;
    try { unlinkSync(join(projectDir, SESSION_FILE)); } catch {}
  };
  if (projectDir) {
    const cached = readSession(projectDir);
    if (cached) { consumeCache(); return {loginUrl: cached.login_url, source: 'cache'}; }
  }
  const token = process.env.ACCESS_TOKEN;
  const nonce = process.env.ACCESS_NONCE;
  if (!token || !nonce) return {loginUrl: null, source: 'none'};
  const loginUrl = await exchangeAdminLogin(origin, token, nonce);
  if (projectDir) writeSession(projectDir, loginUrl);
  consumeCache();
  return {loginUrl, source: 'env'};
}
