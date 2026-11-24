import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import test from "node:test";
import { extractFaq } from "../faq.mjs";

test("extractFaq sichert Fragen, Antworten und Closed-Heights", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "framer-html-faq-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const fixture = join(dir, "fixture.html");
  writeFileSync(fixture, `<!doctype html><style>.faq-row{height:80px;overflow:hidden}.question-row{height:34px}.answer{display:none}</style><div class="faq-row"><div class="question-row" data-framer-name="Question Row"><span data-framer-name="Question">First?</span></div><div class="answer" data-framer-name="Answer">First answer.</div></div><div class="faq-row"><div class="question-row" data-framer-name="Question Row"><span data-framer-name="Question">Second?</span></div><div class="answer" data-framer-name="Answer">Second answer.</div></div><script>for(const row of document.querySelectorAll('.faq-row'))row.addEventListener('click',()=>{const answer=row.querySelector('.answer');answer.style.display=answer.style.display==='block'?'none':'block'})</script>`);

  const result = await extractFaq({
    url: pathToFileURL(fixture).href,
    rowSelector: ".faq-row",
    outputDir: join(dir, "out"),
    viewports: [{ name: "desktop", width: 800, height: 600 }],
  });

  const saved = JSON.parse(readFileSync(join(dir, "out/faq.json"), "utf8"));
  assert.equal(result.items, 2);
  assert.deepEqual(saved.map((item) => [item.question, item.answer]), [["First?", "First answer."], ["Second?", "Second answer."]]);
  assert.deepEqual(saved[0].closedHeights, { desktop: 80 });
  assert.equal(saved[0].closedPadding, 46);
});
