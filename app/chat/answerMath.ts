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

export const answerMath: Plugin<[], Root> = function () {
  remarkMath.call(this, { singleDollarTextMath: false });
  this.data().micromarkExtensions!.push({ text: { [dollar]: singleDollar } });
};
