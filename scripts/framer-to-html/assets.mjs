/* global fetch, Buffer */
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { basename, extname, join } from "node:path";
import { posix } from "node:path";
import { load } from "cheerio";

const FONT_EXTENSIONS = new Set([".woff", ".woff2", ".ttf", ".otf", ".eot"]);
const URL_PATTERN = /url\(\s*(['"]?)([^'")]+)\1\s*\)/gi;

function resolveUrl(value, baseUrl) {
  try {
    return new URL(value, baseUrl).href;
  } catch {
    return null;
  }
}

function assetUrl(value, baseUrl) {
  if (!value || /^(data:|blob:|#)/i.test(value)) return null;
  const resolved = resolveUrl(value, baseUrl);
  return resolved && /^https?:$/i.test(new URL(resolved).protocol) ? resolved : null;
}

function addSrcset(value, baseUrl, urls) {
  if (!value) return;
  for (const candidate of String(value).split(",")) {
    const url = assetUrl(candidate.trim().split(/\s+/)[0], baseUrl);
    if (url) urls.add(url);
  }
}

export function collectExternalResourceUrls(html) {
  const $ = load(html);
  const urls = new Set();
  for (const element of $("script[src], link[rel='stylesheet'][href], link[rel='icon'][href], link[rel='manifest'][href], link[rel='preload'][href], img[src], source[src], video[src], audio[src], track[src], embed[src], object[data], input[type='image'][src]").toArray()) {
    const node = $(element);
    for (const attribute of ["src", "href", "data"]) {
      const value = node.attr(attribute);
      if (value && /^https?:\/\//i.test(value)) urls.add(value);
    }
    for (const candidate of String(node.attr("srcset") ?? "").split(",")) {
      const value = candidate.trim().split(/\s+/)[0];
      if (value && /^https?:\/\//i.test(value)) urls.add(value);
    }
  }
  for (const element of $("style, [style]").toArray()) {
    const css = element.tagName === "style" ? $(element).text() : $(element).attr("style") ?? "";
    for (const match of css.matchAll(URL_PATTERN)) {
      if (/^https?:\/\//i.test(match[2])) urls.add(match[2]);
    }
  }
  return [...urls].sort();
}

export function collectCssAssetUrls(css, baseUrl) {
  const urls = new Set();
  for (const match of String(css).matchAll(URL_PATTERN)) {
    const url = assetUrl(match[2], baseUrl);
    if (url) urls.add(url);
  }
  return [...urls];
}

export function collectAssetUrls(html, baseUrl) {
  const $ = load(html);
  const urls = new Set();
  for (const element of $("[src], [srcset], [poster]").toArray()) {
    const node = $(element);
    const src = assetUrl(node.attr("src"), baseUrl);
    if (src) urls.add(src);
    addSrcset(node.attr("srcset"), baseUrl, urls);
    const poster = assetUrl(node.attr("poster"), baseUrl);
    if (poster) urls.add(poster);
  }
  for (const element of $("link[rel='icon'], link[rel='manifest'], link[rel='preload']").toArray()) {
    const url = assetUrl($(element).attr("href"), baseUrl);
    if (url) urls.add(url);
  }
  for (const element of $("style, [style]").toArray()) {
    const css = element.tagName === "style" ? $(element).text() : $(element).attr("style") ?? "";
    for (const match of css.matchAll(URL_PATTERN)) {
      const url = assetUrl(match[2], baseUrl);
      if (url) urls.add(url);
    }
  }
  return [...urls];
}

function localAssetPath(url, usedNames) {
  const parsed = new URL(url);
  const extension = extname(parsed.pathname).toLowerCase();
  const folder = FONT_EXTENSIONS.has(extension) ? "fonts" : extension === ".css" ? "css" : "img";
  const original = basename(parsed.pathname) || "asset";
  let name = original;
  if (usedNames.has(`${folder}/${name}`)) {
    const hash = createHash("sha256").update(url).digest("hex").slice(0, 8);
    name = `${hash}-${original}`;
  }
  usedNames.add(`${folder}/${name}`);
  return `assets/${folder}/${name}`;
}

export async function downloadAssets(urls, outputDir, fetchImpl = fetch) {
  const mapping = {};
  const usedNames = new Set();
  const jobs = [...new Set(urls)].map(async (url) => {
    const response = await fetchImpl(url);
    if (!response.ok) throw new Error(`Asset-Abruf fehlgeschlagen (${response.status}): ${url}`);
    const relative = localAssetPath(url, usedNames);
    const path = join(outputDir, ...relative.split("/"));
    mkdirSync(join(path, ".."), { recursive: true });
    writeFileSync(path, Buffer.from(await response.arrayBuffer()));
    mapping[url] = relative;
  });
  await Promise.all(jobs);
  return mapping;
}

function rewriteSrcset(value, baseUrl, mapping) {
  return String(value).split(",").map((candidate) => {
    const trimmed = candidate.trim();
    const [url, ...descriptor] = trimmed.split(/\s+/);
    const absolute = assetUrl(url, baseUrl);
    return [mapping[absolute] ?? url, ...descriptor].join(" ");
  }).join(", ");
}

export function rewriteHtmlAssets($, baseUrl, mapping) {
  for (const element of $("[src], [srcset], [poster], [style]").toArray()) {
    const node = $(element);
    for (const attribute of ["src", "poster"]) {
      const value = node.attr(attribute);
      const absolute = assetUrl(value, baseUrl);
      if (absolute && mapping[absolute]) node.attr(attribute, mapping[absolute]);
    }
    if (node.attr("srcset")) node.attr("srcset", rewriteSrcset(node.attr("srcset"), baseUrl, mapping));
    const style = node.attr("style");
    if (style) node.attr("style", rewriteCss(style, mapping, "", baseUrl));
  }
  for (const element of $("link[rel='icon'], link[rel='manifest'], link[rel='preload']").toArray()) {
    const node = $(element);
    const absolute = assetUrl(node.attr("href"), baseUrl);
    if (absolute && mapping[absolute]) node.attr("href", mapping[absolute]);
  }
}

export function rewriteCss(css, mapping, fromDir = "assets/css", baseUrl) {
  return css.replace(URL_PATTERN, (whole, quote, rawUrl) => {
    const absolute = assetUrl(rawUrl, baseUrl);
    const local = absolute ? mapping[absolute] : mapping[rawUrl];
    if (!local) return whole;
    const relative = fromDir ? posix.relative(fromDir, local) : local;
    return `url(${quote}${relative}${quote})`;
  });
}
