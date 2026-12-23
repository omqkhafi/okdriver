import { sql } from "../api/postgres.ts";

// The label and the inputs of every corpus query. `inputs` is a list of argument lists that takes every branch.
export type Label = "extract" | "refuse" | "safe";
export interface Case {
  file: string;
  fn: string;
  kind: "static" | "fragment" | "conditional" | "list" | "identifier" | "raw" | "dynamic" | "trap" | "dialect" | "planted";
  label: Label;
  inputs: unknown[][];
  /** The finding a correct validator reports, for planted mistakes. */
  planted?: "unknown-table" | "unknown-column" | "syntax" | "placeholder";
}

const cases: Case[] = [];
const add = (file: string, kind: Case["kind"], label: Label, rows: Record<string, unknown[][] | [unknown[][], Case["planted"]]>) => {
  for (const [fn, row] of Object.entries(rows)) {
    const planted = typeof row[1] === "string" ? (row[1] as Case["planted"]) : undefined;
    cases.push({ file, fn, kind, label, inputs: (planted ? row[0] : row) as unknown[][], ...(planted ? { planted } : {}) });
  }
};

add("static.ts", "static", "extract", {
  pointSelect: [["k"]], longUpsert: [["q", "k", "{}", 1]], claimSkipLocked: [["q"]], fencedInsertSelect: [["q", "{}", "k"]],
  updateReturningFence: [["c", "k"]], claimSubquery: [["w"]], orderedQueueClaim: [["w", "q"]], insertAndNotify: [["q", "{}", "c"]],
  jsonExclusion: [["q", "[]"]], setConfigStamp: [["t", "u"]], advisoryLock: [["n"]], notify: [["c"]], hybridSearch: [["x", "t"]],
  recursiveGuard: [[1]], windowRank: [["t"]], aggregate: [["t", 1]], lateralInclude: [["t"]], keysetPage: [[1]], limitedDelete: [[5]],
  otherSchema: [["a"]], jsonOperators: [["{}"]], catalog: [["public"]], existsRead: [["e"]], insertDefaults: [[]],
});
add("fragments.ts", "fragment", "extract", {
  sharedColumns: [[1]], tenantPredicate: [["t"]], crossFilePage: [["t", 10, 0]], constantTable: [["paid"]], composedCte: [["t"]],
  literalArgument: [[1]], nestedThree: [["paid", 1]], rawConstantTable: [["k"]], nowExpression: [[1]], exists: [["e"]],
  badSharedColumn: [[[1]], "unknown-column"] as never,
});
add("fragments.ts", "fragment", "safe", { namespaceImport: [[]] });
add("conditional.ts", "conditional", "extract", {
  optionalFilter: [[null, 1], ["paid", 1]],
  optionalAndList: [true, false].flatMap((a) => [true, false].flatMap((b) => [true, false].flatMap((c) => [true, false].map((d) => [a ? "t" : null, b ? "p" : null, c, d ? 5 : null])))),
  orderDirection: [["asc"], ["desc"]], orderLookup: [["newest"], ["total"], ["id"]], lockSuffix: [["none", 1], ["update", 1], ["share", 1], ["skip", 1]],
  conflictMode: [["k", "s", true], ["k", "s", false]], correlatedSameText: [[true, 1], [false, 1]],
  joinedOptionals: [true, false].flatMap((a) => [true, false].flatMap((b) => [true, false].map((c) => [a ? "paid" : null, b ? 1 : null, c ? "2026-01-01" : null]))),
  rowLockWait: [[true], [false]], includeArchived: [[{ archived: true }], [{ archived: false }]],
});
add("lists.ts", "list", "extract", {
  inList: [[[1]], [[1, 2, 3, 4, 5]]], equalsAny: [[[1]], [[1, 2]]], literalList: [["a", "b"]],
  multiRowInsert: [[[{ order: 1, sku: "a", qty: 1 }]], [[{ order: 1, sku: "a", qty: 1 }, { order: 1, sku: "b", qty: 2 }, { order: 2, sku: "c", qty: 3 }]]],
  valuesGuard: [[[{ order: 1, sku: "a" }], "t"], [[{ order: 1, sku: "a" }, { order: 2, sku: "b" }], "t"]],
  batchUpdate: [[[{ id: 1, total: "1" }]], [[{ id: 1, total: "1" }, { id: 2, total: "2" }]]],
  emptyOrList: [[[]], [[1]], [[1, 2, 3]]], constantColumns: [[]], unionPerQueue: [[["a"]], [["a", "b", "c"]]],
});
add("identifiers.ts", "identifier", "extract", {
  qualified: [["a"]], sortColumn: [["email"], ["created"]], ternaryName: [[true], [false]], ternaryColumn: [[true, "v"], [false, "v"]],
});
add("identifiers.ts", "raw", "extract", { rawExpression: [["t"]] });
add("dynamic.ts", "dynamic", "refuse", {
  whereTree: [[{ column: "status", value: "a" }], [{ and: [{ column: "status", value: "a" }, { and: [{ column: "status", value: "b" }] }] }]],
  dynamicInsert: [[{ email: "e" }], [{ email: "e", name: "n" }]], dynamicUpdate: [[{ name: "n" }, 1], [{ name: "n", role: "r" }, 1]],
  tableFromInput: [["users"], ["orders"]], userSql: [["select 1"], ["select id from users"]], inlinedLimit: [[1], [2]], typedColumn: [["email"], ["name"]],
  pushLoop: [[["a"]], [["a", "b"]]], branchingRows: [[[{ total: "1" }, { total: null }]]],
  fragmentParameter: [[sql`status = ${"paid"}`]], registry: [["paid"]], recursiveCount: [[0], [2]],
});
add("traps.ts", "trap", "safe", {
  letAccumulation: [[null], ["paid"]], mutatedArray: [[true], [false]], mutatedObject: [[]], shadowed: [[1]],
  correlatedRewritten: [[null], [1]], reassignedCondition: [[true], [false]], reassignedParameter: [[1]], aliasedObject: [[]], castPush: [[]], helperTwice: [[1, 2], [2, 1], [1, 1], [2, 2]], mergeRows: [[1]], returningOldNew: [[1]], changedByCall: [[true], [false]], dollarText: [[1]],
  questionOperator: [["k"]], commentedSlot: [[1]], aliasColumns: [[]], orderByAlias: [[]], wholeRow: [[]], functionSource: [[2]],
});
add("dialects-mysql.ts", "dialect", "extract", { myUpsert: [["k", "s"]], myClaim: [["q"]], myQuestionText: [[1]], myList: [[[1]], [[1, 2]]] });
add("dialects-mysql.ts", "planted", "extract", { myQuotedSlot: [[["n"]], "placeholder"] as never });
add("dialects-mariadb.ts", "dialect", "extract", { mariaReturning: [["q", "{}"]], mariaOptional: [[null], ["q"]] });
add("dialects-sqlite.ts", "dialect", "extract", { liteUpsert: [["k", "s"]], liteRows: [[[{ a: "x" }]], [[{ a: "x" }, { a: "y" }]]], liteBraces: [[]] });
add("errors.ts", "planted", "extract", {
  unknownTable: [[[1]], "unknown-table"], unknownColumn: [[[1]], "unknown-column"], unknownInBranch: [[[true], [false]], "unknown-column"],
  unknownInsertColumn: [[["n"]], "unknown-column"], unknownSetColumn: [[[1]], "unknown-column"], unknownAlias: [[[1]], "unknown-table"],
  unknownExcluded: [[["k"]], "unknown-column"], unknownReturning: [[[1]], "unknown-column"], unknownThroughCte: [[[]], "unknown-column"],
  unknownCorrelated: [[["t"]], "unknown-column"], quotedSlot: [[["n"]], "placeholder"], trailingWhere: [[[null], ["paid"]], "syntax"],
  onlyWhenBoth: [[[true, true], [true, false], [false, true], [false, false]], "unknown-table"],
} as never);
add("errors.ts", "planted", "extract", { impossiblePair: [[null], ["e"]] });

export default cases;
