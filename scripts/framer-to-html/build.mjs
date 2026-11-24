/* global fetch */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { load } from "cheerio";
import { collectAssetUrls, collectCssAssetUrls, collectExternalResourceUrls, downloadAssets, rewriteCss, rewriteHtmlAssets } from "./assets.mjs";
import { writeReport } from "./report.mjs";

const HONEYPOT_NAMES = new Set([
  "website", "company", "message", "subject", "title", "description", "feedback", "notes", "details", "remarks", "comments",
]);

export async function buildStaticReplica({ html, sourceUrl, outputDir, fetchImpl = fetch }) {
  const $ = load(html);
  const appearText = $("#__framer__appearAnimationsContent").text();
  const styles = $("style").map((_, element) => $(element).text()).get();
  const scriptsRemoved = $("script").length;
  $("script").remove();
  $("style").remove();
  $("link[rel='modulepreload'], link[rel='preconnect'], link[rel='dns-prefetch']").remove();

  let honeypotFieldsRemoved = 0;
  $("form [name]").each((_, element) => {
    if (HONEYPOT_NAMES.has($(element).attr("name"))) {
      $(element).remove();
      honeypotFieldsRemoved += 1;
    }
  });
  $("form").removeAttr("action").removeAttr("method");
  $("form button[type='submit']").attr("type", "button");

  const mapping = {};
  mkdirSync(join(outputDir, "assets/css"), { recursive: true });
  let externalIndex = 0;
  for (const element of $("link[rel='stylesheet']").toArray()) {
    const link = $(element);
    const cssUrl = new URL(link.attr("href"), sourceUrl).href;
    const response = await fetchImpl(cssUrl);
    if (!response.ok) throw new Error(`Stylesheet-Abruf fehlgeschlagen (${response.status}): ${cssUrl}`);
    const cssText = await response.text();
    const cssMapping = await downloadAssets(collectCssAssetUrls(cssText, cssUrl), outputDir, fetchImpl);
    Object.assign(mapping, cssMapping);
    const local = `assets/css/external-${externalIndex}.css`;
    writeFileSync(join(outputDir, ...local.split("/")), rewriteCss(cssText, cssMapping, "assets/css", cssUrl), "utf8");
    link.attr("href", local);
    externalIndex += 1;
  }
  const urls = collectAssetUrls(html, sourceUrl);
  Object.assign(mapping, await downloadAssets(urls, outputDir, fetchImpl));
  rewriteHtmlAssets($, sourceUrl, mapping);
  const css = styles.map((style) => rewriteCss(style, mapping, "assets/css", sourceUrl)).join("\n");
  mkdirSync(join(outputDir, "assets/js"), { recursive: true });
  mkdirSync(join(outputDir, "verification/source"), { recursive: true });
  writeFileSync(join(outputDir, "assets/css/styles.css"), `${css}\n`, "utf8");
  writeFileSync(join(outputDir, "assets/css/extra.css"), "", "utf8");
  writeFileSync(join(outputDir, "assets/css/motion.css"), "", "utf8");
  writeFileSync(join(outputDir, "assets/js/main.js"), "", "utf8");
  writeFileSync(join(outputDir, "verification/source/live.html"), html, "utf8");
  if (appearText) {
    writeFileSync(join(outputDir, "verification/source/appear.json"), `${JSON.stringify(JSON.parse(appearText), null, 2)}\n`, "utf8");
  }

  $("head").append('<link rel="stylesheet" href="assets/css/styles.css">');
  $("head").append('<link rel="stylesheet" href="assets/css/extra.css">');
  $("head").append('<link rel="stylesheet" href="assets/css/motion.css">');
  $("body").append('<script defer src="assets/js/main.js"></script>');
  writeFileSync(join(outputDir, "index.html"), $.html(), "utf8");

  const remainingExternalUrls = collectExternalResourceUrls($.html());
  const report = {
    sourceUrl,
    scriptsRemoved,
    honeypotFieldsRemoved,
    assetsDownloaded: Object.keys(mapping).length,
    remainingExternalUrls,
  };
  writeReport(join(outputDir, "verification"), report);
  return report;
}
