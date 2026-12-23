import { visit } from "unist-util-visit";
import type {} from "micromark-extension-math";
import type {} from "remark-parse";
import type { Construct, State } from "micromark-util-types";
import type { Root } from "mdast";
import type { Plugin } from "unified";
import remarkMath from "remark-math";

const dollar = 36;
const singleDollar: Construct = {
  previous: (code) => code !== dollar,
  tokenize(effects, ok, nok) {
    let whitespace = true;
    const after: State = (code) =>
      code !== null && code >= 48 && code <= 57 ? nok(code) : ok(code);

    const body: State = (code) => {
      if (code === null || code < -2 || code === 96) return nok(code);
      if (code === dollar) {
        // A price followed by another price or formula must not consume its opener.
        if (whitespace) return nok(code);
        effects.exit("mathTextData");
        effects.consume(code);
        effects.exit("mathText");
        return after;
      }
      whitespace = code === 32 || code < 0;
      effects.consume(code);
      return body;
    };

    return (code) => {
      effects.enter("mathText");
      effects.consume(code);
      return (next) => {
        if (next === null || next <= 32 || next === dollar) return nok(next);
        effects.enter("mathTextData");
        return body(next);
      };
    };
  },
};

const slash = 92;
const latex: Construct = {
  tokenize(effects, ok, nok) {
    let closing: number;
    let inData = false;
    function startData() {
      if (!inData) effects.enter("mathTextData");
      inData = true;
    }
    function endData() {
      if (inData) effects.exit("mathTextData");
      inData = false;
    }
    const end: Construct = {
      partial: true,
      tokenize(check, yes, no) {
        return (code) => {
          check.consume(code);
          return (next) => next === closing ? yes(next) : no(next);
        };
      },
    };

    const finish: State = (code) => {
      endData();
      effects.enter("mathTextSequence");
      effects.consume(code);
      return (next) => {
        effects.consume(next);
        effects.exit("mathTextSequence");
        effects.exit("mathText");
        return ok;
      };
    };

    const command: State = (code) => {
      startData();
      effects.consume(code);
      return (next) => {
        if (next === null || next < -2) return nok(next);
        effects.consume(next);
        return body;
      };
    };

    const body: State = (code) => {
      if (code === null || code === 96) return nok(code);
      // Micromark needs a separate token at each Markdown line boundary.
      if (code < -2) {
        endData();
        effects.enter("lineEnding");
        effects.consume(code);
        effects.exit("lineEnding");
        return body;
      }
      if (code === slash) return effects.check(end, finish, command)(code);
      startData();
      effects.consume(code);
      return body;
    };

    return (code) => {
      effects.enter("mathText");
      effects.enter("mathTextSequence");
      effects.consume(code);
      return (next) => {
        if (next !== 40 && next !== 91) return nok(next);
        closing = next === 40 ? 41 : 93; // \) or \]
        effects.consume(next);
        effects.exit("mathTextSequence");
        return body;
      };
    };
  },
};

export const answerMath: Plugin<[], Root> = function () {
  remarkMath.call(this, { singleDollarTextMath: false });
  this.data().micromarkExtensions!.push({
    text: { [dollar]: singleDollar, [slash]: latex },
  });

  // One-line double dollars and bracket math are parsed in inline context.
  return (tree, file) => {
    const source = String(file);
    visit(tree, "inlineMath", (node) => {
      const start = node.position?.start.offset;
      if (start === undefined || !node.data) return;
      if (source.startsWith("$$", start) || source.startsWith("\\[", start)) {
        node.data.hProperties = { className: ["language-math", "math-display"] };
      }
    });
  };
};
