# Toy test of the rules

Synthetic result sets with a known answer, decided by the same functions that decide the real results (`lib/evaluate.ts`).

| case | expected | got | agree |
| --- | --- | --- | --- |
| every unit verified | core | core | true |
| one mismatch on one version of one engine | extension | extension | true |
| the oracle does not show the field on one engine | extension | extension | true |
| nothing checked on one unit | extension | extension | true |
| mismatch on all units of one engine | extension | extension | true |
| a unit has no result file | extension | extension | true |
| perfect resume, 320 cuts | true/true | true/true | true |
| 299 cuts | false/false | false/false | true |
| one lost transaction | false/false | false/false | true |
| one partial transaction | false/false | false/false | true |
| duplicates only: correct, not exactly once | true/false | true/false | true |
| a bad engine does not spoil another | true/true | true/true | true |
| a planted fault with all-zero checks is not caught | false | false | true |
| planted faults caught through duplicates alone | true | true | true |
| a fault not run on one engine is not caught | false | false | true |
