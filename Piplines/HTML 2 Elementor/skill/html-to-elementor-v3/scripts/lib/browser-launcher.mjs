// Gemeinsamer Browser-Launcher fuer die Pipeline-Scripts (Capture, Layout-Vergleich).
//
// Vertrag: loadLaunch({toolManifest, callerUrl}) gibt eine launch(options)-Funktion
// zurueck, die eine puppeteer-kompatible Browser-Instanz oeffnet. Aufgeloest wird in
// dieser Reihenfolge:
//   1. echtes puppeteer / puppeteer-core ueber das optionale toolManifest (package.json)
//      oder die Aufrufer-Aufloesung (bestehender Vertrag aus Runde 1/18),
//   2. playwright / playwright-core mit einem kleinen API-Adapter, wenn puppeteer
//      nicht installiert ist (auf dieser Maschine liegt playwright im Senify-Repo,
//      G:\Senify\node_modules),
//   3. ein hilfreicher Fehler mit Installationshinweis.
//
// Der Playwright-Fallback macht die temporaeren .scratch/puppeteer-tools Manifeste
// ueberfluessig, ohne den bestehenden puppeteer-Weg zu entfernen.
import {createRequire} from 'node:module';
import {resolve} from 'node:path';
import {existsSync} from 'node:fs';

const CHROME_CANDIDATES = [
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  process.env.LOCALAPPDATA ? process.env.LOCALAPPDATA + '\\Google\\Chrome\\Application\\chrome.exe' : '',
  process.env.PROGRAMFILES ? process.env.PROGRAMFILES + '\\Google\\Chrome\\Application\\chrome.exe' : '',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
].filter(Boolean);

function defaultChromePath() {
  return CHROME_CANDIDATES.find(p => p && existsSync(p)) || undefined;
}

function tryRequire(req, name) {
  try {
    return req(name);
  } catch (error) {
    if (error && error.code === 'MODULE_NOT_FOUND') return null;
    throw error;
  }
}

// Bildet die wenigen puppeteer-Aufrufe ab, die die Pipeline nutzt. Alles andere
// (goto, evaluate, on, screenshot, waitForTimeout, close, ...) wird unveraendert
// an die Playwright-Instanz durchgereicht.
function wrapPage(page) {
  return new Proxy(page, {
    get(target, prop, receiver) {
      if (prop === 'emulateMediaFeatures') {
        return async (features) => {
          const media = {};
          for (const feature of features || []) {
            if (feature.name === 'prefers-reduced-motion') {
              media.reducedMotion = feature.value === 'reduce' ? 'reduce' : 'no-preference';
            } else if (feature.name === 'prefers-color-scheme') {
              media.colorScheme = feature.value;
            } else if (feature.name === 'prefers-contrast' || feature.name === 'forced-colors') {
              media.forcedColors = feature.value === 'more' || feature.value === 'active' ? 'active' : 'none';
            }
          }
          if (Object.keys(media).length) await target.emulateMedia(media);
        };
      }
      if (prop === 'setViewport') {
        return async (viewport) => {
          if (!viewport) return;
          await target.setViewportSize({
            width: viewport.width || 1280,
            height: viewport.height || 720,
          });
          // deviceScaleFactor ist bei Playwright eine Context-Option; der Pipeline-Wert 1
          // ist der Playwright-Default und braucht keine Laufzeit-Aenderung.
        };
      }
      const value = Reflect.get(target, prop, receiver);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
}

async function launchPlaywright(pw, options) {
  const executablePath = options.executablePath || defaultChromePath();
  const browser = await pw.chromium.launch({
    executablePath,
    headless: options.headless === false ? false : true,
    args: options.args || [],
  });
  // Ein geteilter Context entspricht den Tabs, die puppeteer ueber browser.newPage()
  // oeffnet. ignoreHTTPSErrors wie bei check-rendered-seo.mjs (lokale Zertifikate).
  const context = await browser.newContext({ignoreHTTPSErrors: true});
  return {
    newPage: async () => wrapPage(await context.newPage()),
    newContext: (contextOptions) => browser.newContext(contextOptions),
    close: () => browser.close(),
    version: () => browser.version(),
    _playwrightBrowser: browser,
  };
}

export function loadLaunch({toolManifest, callerUrl} = {}) {
  const base = toolManifest && toolManifest !== '-' ? resolve(toolManifest) : callerUrl;
  if (!base) {
    throw new Error('loadLaunch: entweder toolManifest (package.json-Pfad) oder callerUrl (import.meta.url) angeben.');
  }
  const req = createRequire(base);

  const puppeteer = tryRequire(req, 'puppeteer') || tryRequire(req, 'puppeteer-core');
  if (puppeteer && typeof puppeteer.launch === 'function') {
    return (options = {}) => puppeteer.launch(options);
  }

  const playwright = tryRequire(req, 'playwright') || tryRequire(req, 'playwright-core');
  if (playwright && playwright.chromium && typeof playwright.chromium.launch === 'function') {
    return (options = {}) => launchPlaywright(playwright, options);
  }

  throw new Error(
    'Weder puppeteer noch playwright ist ueber ' + base + ' aufloesbar. ' +
    'Entweder playwright im Repo installieren (z.B. pnpm add -D playwright) oder ein puppeteer-Manifest ' +
    '(package.json mit puppeteer/puppeteer-core) als Argument uebergeben. ' +
    'Auf dieser Maschine liegt playwright im Senify-Repo (G:\\Senify\\node_modules).'
  );
}
