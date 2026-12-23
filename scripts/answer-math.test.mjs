import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import remarkBreaks from "remark-breaks";
import rehypeKatex from "rehype-katex";
import { answerMath } from "../app/chat/answerMath.ts";

function render(text) {
  return renderToStaticMarkup(createElement(Markdown, {
    remarkPlugins: [remarkGfm, answerMath, remarkBreaks],
    rehypePlugins: [rehypeKatex],
  }, text));
}

test("prices remain literal, including before a formula", () => {
  for (const text of ["비용은 $10 또는 $20입니다.", "$10~$20", "$1,000.50 / $2,000"]) {
    assert.equal(render(text), `<p>${text}</p>`);
  }
  assert.match(render("가격 $10, 공식 $x^2$"), /가격 \$10, 공식 .*<msup>/);
});

test("single dollar formulas and escaped currency", () => {
  assert.match(render("$2 + 3$"), /<mn>2<\/mn><mo>\+<\/mo><mn>3/);
  assert.equal(render(String.raw`\$10과 \$20`), "<p>$10과 $20</p>");
});
