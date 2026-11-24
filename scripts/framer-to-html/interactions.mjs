import { load } from "cheerio";

export function prepareInteractionMarkup(html, faqItems, selectors = {}) {
  const $ = load(html);
  const faq = {
    rowSelector: ".framer-16ewk66",
    questionSelector: ".framer-1yk302b",
    answerContainerSelector: ".framer-6jEEX",
    ...selectors.faq,
    answerClass: (selectors.faq?.answerClass ?? "framer-1nkupcn").replace(/^\./, ""),
  };
  const menu = {
    triggerSelector: ".framer-1cjha5s",
    navSelector: 'nav[data-framer-name="Phone"]',
    ...selectors.menu,
  };
  $(faq.rowSelector).each((index, rowElement) => {
    const row = $(rowElement);
    const item = faqItems[index];
    row.attr("data-faq-state", "closed");
    row.attr("data-faq-index", String(index));
    for (const [viewport, height] of Object.entries(item?.closedHeights ?? {})) {
      row.attr(`data-faq-closed-height-${viewport}`, String(height));
    }
    if (item?.closedPadding !== undefined) row.attr("data-faq-closed-padding", String(item.closedPadding));
    const question = row.find(faq.questionSelector).first();
    question.attr({
      role: "button",
      tabindex: "0",
      "aria-expanded": "false",
      "aria-controls": `faq-answer-${index}`,
    });
    row.find(`.${faq.answerClass}`).remove();
    if (!item) return;
    const answer = $(`<div class="${faq.answerClass}" id="faq-answer-${index}" data-framer-name="Answer" data-framer-component-type="RichTextContainer" aria-hidden="true"><p class="framer-text" dir="auto"><span class="framer-text"></span></p></div>`);
    answer.find("span").text(item.answer);
    const container = row.find(faq.answerContainerSelector).first();
    (container.length ? container : row).append(answer);
  });
  $(menu.triggerSelector).attr({ role: "button", tabindex: "0", "aria-expanded": "false", "aria-controls": "site-navigation" });
  $("nav#site-navigation").removeAttr("id");
  const phoneNav = $(menu.navSelector).first();
  (phoneNav.length ? phoneNav : $("nav").first()).attr("id", "site-navigation");
  $("form").attr("data-visual-only", "true");
  $("form button[type='submit']").attr("type", "button");
  return $.html();
}
