#!/usr/bin/env bash
# Does the toy test notice a broken rule? Three single-clause mutations of rulelib.ts, each run through rule-toy.ts; each must make some case fail.
set -uo pipefail
cd "$(dirname "$0")"
run() { # name, sed expression
  sed "$2" lib/rulelib.ts > lib/rulelib.mut.ts
  sed "s#./lib/rulelib.ts#./lib/rulelib.mut.ts#" rule-toy.ts > rule-toy.mut.ts
  echo "mutation: $1"; node rule-toy.mut.ts | grep -E "FAIL|cases held"
  rm -f lib/rulelib.mut.ts rule-toy.mut.ts
}
run "minimum effect 5 percent instead of 10" 's/export const MIN_EFFECT = 0.10;/export const MIN_EFFECT = 0.05;/'
run "noise floor ignores the null gap" 's/const floor = Math.max(FLOOR_MIN, 2 \* Math.max(gapX, gapY));/const floor = FLOOR_MIN;/'
run "repeat pass not required (a main-pass win stands)" "s/if (a === b) verdict = a;/if (a === b || b === 'none') verdict = a;/"
