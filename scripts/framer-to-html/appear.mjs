import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { load } from "cheerio";

function number(value) {
  return Number.isInteger(value) ? String(value) : String(Number(value.toFixed(6)));
}

function transformOf(state) {
  const x = number(state.x ?? 0);
  const y = number(state.y ?? 0);
  const scale = number(state.scale ?? 1);
  const rotate = number(state.rotate ?? 0);
  const rotateX = number(state.rotateX ?? 0);
  const rotateY = number(state.rotateY ?? 0);
  const skewX = number(state.skewX ?? 0);
  const skewY = number(state.skewY ?? 0);
  return `translate3d(${x}px, ${y}px, 0) scale(${scale}) rotate(${rotate}deg) rotateX(${rotateX}deg) rotateY(${rotateY}deg) skew(${skewX}deg, ${skewY}deg)`;
}

function stateCss(state) {
  return `opacity:${number(state.opacity ?? 1)};transform:${transformOf(state)}`;
}

function keyframeName(id) {
  return `framer-appear-${id.replace(/[^a-zA-Z0-9_-]/g, "-")}`;
}

export function generateAppearCss(spec) {
  const blocks = [];
  for (const [id, variants] of Object.entries(spec)) {
    const animation = variants.default;
    if (!animation?.initial || !animation?.animate) continue;
    const transition = animation.animate.transition ?? {};
    const duration = number(transition.duration ?? 0.6);
    const delay = number(transition.delay ?? 0);
    const ease = Array.isArray(transition.ease) ? transition.ease.map(number).join(",") : "0.22,1,0.36,1";
    const name = keyframeName(id);
    blocks.push(`[data-framer-appear-id="${id}"]{animation: ${name} ${duration}s cubic-bezier(${ease}) ${delay}s both}`);
    blocks.push(`@keyframes ${name}{from{${stateCss(animation.initial)}}to{${stateCss(animation.animate)}}}`);
    blocks.push(`@media (prefers-reduced-motion: reduce){[data-framer-appear-id="${id}"]{animation: none !important;${stateCss(animation.animate)}}}`);
  }
  return `${blocks.join("\n")}\n`;
}

function stripMotionState(style) {
  const cleaned = style
    .replace(/(?:^|;)\s*opacity:[^;]+/gi, "")
    .replace(/(?:^|;)\s*transform:[^;]+/gi, "")
    .replace(/^;|;$/g, "")
    .trim();
  return cleaned ? cleaned : undefined;
}

export function applyAppearAnimations({ html, spec, outputDir }) {
  const $ = load(html);
  const mappedIds = [];
  const unmappedIds = [];
  const unsupportedVariants = [];
  for (const [id, variants] of Object.entries(spec)) {
    if (variants.default) mappedIds.push(id);
    for (const [variant, animation] of Object.entries(variants)) {
      if (variant !== "default" && JSON.stringify(animation) !== JSON.stringify(variants.default)) {
        unsupportedVariants.push({ id, variant });
      }
    }
  }
  for (const element of $("[data-framer-appear-id]").toArray()) {
    const node = $(element);
    const id = node.attr("data-framer-appear-id");
    if (!mappedIds.includes(id)) unmappedIds.push(id);
    const style = stripMotionState(node.attr("style") ?? "");
    if (style) node.attr("style", style);
    else node.removeAttr("style");
  }
  mkdirSync(join(outputDir, "assets/css"), { recursive: true });
  writeFileSync(join(outputDir, "index.html"), $.html(), "utf8");
  writeFileSync(join(outputDir, "assets/css/motion.css"), generateAppearCss(spec), "utf8");
  return {
    mappedIds: mappedIds.sort(),
    unmappedIds: [...new Set(unmappedIds)].sort(),
    unsupportedVariants,
  };
}
