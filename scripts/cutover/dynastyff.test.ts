import { describe, expect, it } from "vitest";
import {
  assertTlsAllowed,
  buildLoadPlan,
  canonicalJson,
  censusOf,
  censusProblems,
  classifyAccountKey,
  convertValue,
  digestOf,
  dropReason,
  isJsonObjectText,
  keyText,
  mismatchedColumns,
  normaliseValue,
  notNullProblems,
  orphanCount,
  parseLoadArgs,
  pgKind,
  placeholderFor,
  sameValue,
  sampleIndexes,
  seededRandom,
  type TargetColumn,
  type TargetTable,
} from "./lib/dynastyff";

describe("jsonb and NUL handling (review fixes)", () => {
  it("returns the original JSON text (not a re-serialised JSON string) and places it through a text cast", () => {
    const source = '{ "b" : 1 }';
    expect(convertValue(source, "json", "t.raw_json")).toBe(source);
    expect(placeholderFor(3, { kind: "json", dataType: "jsonb" })).toBe("$3::text::jsonb");
    expect(placeholderFor(4, { kind: "text", dataType: "text" })).toBe("$4::text");
  });

  it("rejects NUL characters in text, and NUL in JSON strings or keys, without echoing the value", () => {
    expect(() => convertValue("a\0b", "text", "t.c")).toThrow(/NUL/);
    expect(() => convertValue('{"k":"a\\u0000b"}', "json", "t.raw_json")).toThrow(/NUL/);
    expect(() => convertValue('{"a\\u0000":1}', "json", "t.raw_json")).toThrow(/NUL/);
    let message = "";
    try {
      convertValue('{"k":"secret\\u0000value"}', "json", "t.raw_json");
    } catch (err) {
      message = (err as Error).message;
    }
    expect(message).toContain("t.raw_json");
    expect(message).not.toContain("secret");
  });

  it("recognises JSON objects (null, arrays and scalars are not objects)", () => {
    expect(isJsonObjectText('{"a":1}')).toBe(true);
    expect(isJsonObjectText("[1]")).toBe(false);
    expect(isJsonObjectText('"text"')).toBe(false);
    expect(isJsonObjectText(null)).toBe(false);
    expect(isJsonObjectText("not json")).toBe(false);
  });

  it("treats a string read back from a jsonb column as corruption, and compares the source text by its parsed value", () => {
    expect(sameValue('{"a":1}', '{"a":1}', "json")).toBe(false);
    expect(sameValue({ a: 1 }, '{"a":1}', "json")).toBe(true);
    expect(sameValue(null, null, "json")).toBe(true);
    expect(sameValue(null, '{"a":1}', "json")).toBe(false);
  });

  it("refuses a prod URL with sslmode=disable and accepts one that requires TLS", () => {
    expect(() => assertTlsAllowed("postgresql://u:p@h:5432/db?sslmode=disable")).toThrow(/sslmode=disable/);
    expect(() => assertTlsAllowed("postgresql://u:p@h:5432/db?sslmode=require")).not.toThrow();
    expect(() => assertTlsAllowed("postgresql://u:p@h:5432/db")).not.toThrow();
  });
});

describe("row checks (review fixes)", () => {
  it("counts orphans only where every child key column is set, and matches on the full key", () => {
    const parents = [{ a: 1, b: "x" }, { a: 2, b: "y" }];
    const children = [{ a: 1, b: "x" }, { a: 1, b: "z" }, { a: null, b: "q" }, { a: 2, b: "y" }];
    expect(orphanCount(children, ["a", "b"], parents, ["a", "b"])).toBe(1);
    expect(orphanCount(children, ["a", "b"], [], ["a", "b"])).toBe(3);
  });

  it("reports NOT NULL columns that hold NULL, with names and counts only", () => {
    const rows = [{ x: null, y: 1 }, { x: 2, y: null }, { x: null, y: 3 }];
    expect(notNullProblems("t", rows, [{ name: "x", nullable: false }, { name: "y", nullable: false }])).toEqual([
      "t.x: 2 NULL value(s) in a NOT NULL column",
      "t.y: 1 NULL value(s) in a NOT NULL column",
    ]);
  });

  it("digests primary keys the same way on both sides regardless of input order", () => {
    const a = digestOf([keyText([2, "b"], ["int", "text"]), keyText([1, "a"], ["int", "text"])]);
    const b = digestOf([keyText([1, "a"], ["int", "text"]), keyText([2, "b"], ["int", "text"])]);
    expect(a).toBe(b);
    expect(keyText(["ABCDEF00-0000-4000-8000-000000000000"], ["uuid"])).toBe("abcdef00-0000-4000-8000-000000000000");
    expect(digestOf([])).toBe("d41d8cd98f00b204e9800998ecf8427e");
  });

  it("parses --rehearse and --allow-wal, and refuses --dry-run with --rehearse", () => {
    const opts = parseLoadArgs(["--sqlite", "copy.db", "--target", "local", "--rehearse", "--allow-wal"]);
    expect(opts.rehearse).toBe(true);
    expect(opts.allowWal).toBe(true);
    expect(() => parseLoadArgs(["--sqlite", "a.db", "--target", "local", "--dry-run", "--rehearse"])).toThrow(/mutually/);
  });
});

const col = (name: string, dataType: string, extra: Partial<TargetColumn> = {}): TargetColumn => ({
  name,
  dataType,
  nullable: true,
  identity: false,
  hasDefault: false,
  generated: false,
  ...extra,
});

describe("type conversion", () => {
  it("maps integers and bigints to numbers and rejects unsafe or non-numeric values", () => {
    expect(convertValue(42, "int", "t.c")).toBe(42);
    expect(convertValue(BigInt(7), "int", "t.c")).toBe(7);
    expect(convertValue(null, "int", "t.c")).toBeNull();
    expect(() => convertValue(2 ** 60, "int", "t.c")).toThrow(/whole number/);
    expect(() => convertValue("9", "int", "t.c")).toThrow(/whole number/);
  });

  it("keeps REAL values as numbers and rejects NaN", () => {
    expect(convertValue(1.5, "float", "t.c")).toBe(1.5);
    expect(convertValue(Infinity, "float", "t.c")).toBe(Infinity);
    expect(() => convertValue(Number.NaN, "float", "t.c")).toThrow(/real number/);
  });

  it("passes text and uuid strings through and rejects other types", () => {
    expect(convertValue("abc", "text", "t.c")).toBe("abc");
    expect(() => convertValue(5, "text", "t.c")).toThrow(/expected text/);
    expect(convertValue("ABCDEF", "uuid", "t.c")).toBe("ABCDEF");
  });

  it("parses JSON for a jsonb column and fails on invalid JSON without echoing the input", () => {
    expect(JSON.parse(convertValue('{"b":1,"a":[true]}', "json", "t.raw_json") as string)).toEqual({ b: 1, a: [true] });
    let message = "";
    try {
      convertValue('{"secret-value": oops', "json", "t.raw_json");
    } catch (err) {
      message = (err as Error).message;
    }
    expect(message).toContain("t.raw_json");
    expect(message).not.toContain("secret-value");
  });

  it("turns binary data into a Buffer", () => {
    const out = convertValue(new Uint8Array([1, 2, 255]), "bytea", "t.b") as Buffer;
    expect(Buffer.isBuffer(out)).toBe(true);
    expect(out.toString("hex")).toBe("0102ff");
  });

  it("maps information_schema types and reports unknown ones", () => {
    expect(pgKind("bigint")).toBe("int");
    expect(pgKind("double precision")).toBe("float");
    expect(pgKind("jsonb")).toBe("json");
    expect(pgKind("date")).toBeUndefined();
  });
});

describe("account-key census", () => {
  it("classifies '' , NULL, non-uuid and uuid values", () => {
    expect(classifyAccountKey("")).toBe("empty");
    expect(classifyAccountKey(null)).toBe("null");
    expect(classifyAccountKey("not-a-uuid")).toBe("invalid");
    expect(classifyAccountKey("3F0C1D2E-9A7B-4C1D-8E2F-112233445566")).toBe("uuid");
  });

  it("counts every class and flags non-uuids, missing auth users and NULLs in NOT NULL columns", () => {
    const values = ["", null, "x", "3f0c1d2e-9a7b-4c1d-8e2f-112233445566", "3f0c1d2e-9a7b-4c1d-8e2f-112233445566"];
    const census = censusOf(values);
    expect(census).toEqual({ empty: 1, null: 1, invalid: 1, uuid: 2 });
    expect(censusProblems("t.c", census, 0, true)).toEqual(["t.c: 1 value(s) are not uuids"]);
    expect(censusProblems("t.c", { empty: 0, null: 0, invalid: 0, uuid: 3 }, 2, false)).toEqual([
      "t.c: 2 row(s) reference no auth.users row on the target",
    ]);
    expect(censusProblems("t.c", { empty: 0, null: 2, invalid: 0, uuid: 0 }, 0, false)).toEqual([
      "t.c: 2 NULL value(s) in a NOT NULL column",
    ]);
    expect(censusProblems("t.c", { empty: 4, null: 0, invalid: 0, uuid: 0 }, 0, false)).toEqual([]);
  });

  it("drops rows whose account key is '' and the children of a dropped transaction", () => {
    const dropped = new Set(["tx-1"]);
    expect(dropReason({ user_id: "" }, ["user_id"], dropped)).toBe("account-key-empty");
    expect(dropReason({ transaction_id: "tx-1", player_id: "p" }, [], dropped)).toBe("transaction-dropped");
    expect(dropReason({ transaction_id: "tx-2" }, [], dropped)).toBeNull();
    expect(dropReason({ user_id: null }, ["user_id"], dropped)).toBeNull();
  });
});

describe("load plan", () => {
  const target: TargetTable[] = [
    {
      name: "transactions",
      primaryKey: ["transaction_id"],
      columns: [
        col("transaction_id", "text", { nullable: false }),
        col("raw_json", "jsonb", { nullable: false }),
        col("custom_user_id", "uuid"),
      ],
    },
    {
      name: "transaction_players",
      primaryKey: ["transaction_id", "player_id", "action"],
      columns: [
        col("transaction_id", "text", { nullable: false }),
        col("player_id", "text", { nullable: false }),
        col("action", "text", { nullable: false }),
        col("seq", "bigint", { identity: true, nullable: false }),
      ],
    },
    {
      name: "sync_runs",
      primaryKey: ["id"],
      columns: [
        col("id", "bigint", { identity: true, nullable: false }),
        col("started_at", "bigint", { nullable: false }),
        col("phase", "text"),
      ],
    },
    { name: "meta", primaryKey: ["key"], columns: [col("key", "text", { nullable: false }), col("value", "text")] },
  ];
  const fkEdges = [{ child: "transaction_players", parent: "transactions" }];
  const accountKeys = [{ table: "transactions", column: "custom_user_id" }];

  it("orders parents before children and reports tables absent from the source", () => {
    const plan = buildLoadPlan({
      source: [
        { name: "transaction_players", columns: ["transaction_id", "player_id", "action"] },
        { name: "transactions", columns: ["transaction_id", "raw_json", "custom_user_id"] },
      ],
      target,
      fkEdges,
      accountKeys,
    });
    expect(plan.problems).toEqual([]);
    expect(plan.tables.map((t) => t.table)).toEqual(["transactions", "transaction_players"]);
    expect(plan.absent).toEqual(["meta", "sync_runs"]);
  });

  it("fills seq from the SQLite rowid and leaves nullable columns the source lacks to their defaults", () => {
    const plan = buildLoadPlan({
      source: [{ name: "transaction_players", columns: ["transaction_id", "player_id", "action"] }],
      target,
      fkEdges,
      accountKeys,
    });
    const tp = plan.tables[0];
    expect(tp?.columns.find((c) => c.name === "seq")?.from).toBe("rowid");
    expect(tp?.columns.find((c) => c.name === "action")?.from).toBe("column");
    expect(tp?.matchColumns).toEqual(["transaction_id", "player_id", "action"]);
  });

  it("names unknown source columns and required target columns the source lacks", () => {
    const plan = buildLoadPlan({
      source: [{ name: "transactions", columns: ["transaction_id", "raw_json", "mystery"] }],
      target,
      fkEdges,
      accountKeys,
    });
    expect(plan.problems).toEqual(["transactions: source columns the target lacks: mystery"]);

    const missing = buildLoadPlan({
      source: [{ name: "sync_runs", columns: ["id", "phase"] }],
      target,
      fkEdges,
      accountKeys,
    });
    expect(missing.problems).toEqual(["sync_runs: NOT NULL target columns without defaults that the source lacks: started_at"]);
  });

  it("flags a source table with no dynastyff table", () => {
    const plan = buildLoadPlan({ source: [{ name: "ghost", columns: ["a"] }], target, fkEdges, accountKeys });
    expect(plan.problems).toEqual(["source table ghost has no dynastyff table"]);
  });

  it("reports target columns that the source lacks and that take defaults", () => {
    const plan = buildLoadPlan({
      source: [{ name: "sync_runs", columns: ["id", "started_at"] }],
      target,
      fkEdges,
      accountKeys,
    });
    expect(plan.problems).toEqual([]);
    expect(plan.tables[0]?.defaulted).toEqual(["phase"]);
  });
});

describe("sampling and comparison", () => {
  it("is reproducible for a given seed and returns distinct sorted indexes", () => {
    const a = sampleIndexes(1000, 5, seededRandom(42));
    const b = sampleIndexes(1000, 5, seededRandom(42));
    expect(a).toEqual(b);
    expect(new Set(a).size).toBe(5);
    expect([...a].sort((x, y) => x - y)).toEqual(a);
    expect(sampleIndexes(1000, 5, seededRandom(43))).not.toEqual(a);
  });

  it("returns every index when the table is smaller than the sample", () => {
    expect(sampleIndexes(3, 5, seededRandom(1))).toEqual([0, 1, 2]);
    expect(sampleIndexes(0, 5, seededRandom(1))).toEqual([]);
  });

  it("compares JSON by its parsed value, ignoring key order and spacing", () => {
    expect(canonicalJson({ b: 1, a: { d: 2, c: 3 } })).toBe(canonicalJson(JSON.parse('{"a":{"c":3,"d":2},"b":1}')));
    expect(sameValue({ a: 1, b: 2 }, '{"b":2,"a":1}', "json")).toBe(true);
    expect(sameValue({ a: 1 }, '{"a":2}', "json")).toBe(false);
  });

  it("compares numbers by value even when the target returns them as text", () => {
    expect(normaliseValue("42", "int")).toBe(42);
    expect(sameValue("42", 42, "int")).toBe(true);
    expect(sameValue(0.1, 0.1, "float")).toBe(true);
    expect(sameValue(null, null, "text")).toBe(true);
    expect(sameValue(null, "", "text")).toBe(false);
  });

  it("compares uuids case-insensitively and bytea by content", () => {
    expect(sameValue("ABCDEF00-0000-4000-8000-000000000000", "abcdef00-0000-4000-8000-000000000000", "uuid")).toBe(true);
    expect(sameValue(Buffer.from([1, 2]), new Uint8Array([1, 2]), "bytea")).toBe(true);
  });

  it("names only the mismatched columns, and every column when the target row is missing", () => {
    const columns = [
      { name: "a", kind: "int" as const, dataType: "integer", from: "column" as const },
      { name: "b", kind: "text" as const, dataType: "text", from: "column" as const },
    ];
    expect(mismatchedColumns({ a: 1, b: "x" }, { a: 1, b: "x" }, columns)).toEqual([]);
    expect(mismatchedColumns({ a: 1, b: "y" }, { a: 1, b: "x" }, columns)).toEqual(["b"]);
    expect(mismatchedColumns(undefined, { a: 1, b: "x" }, columns)).toEqual(["(row not found)"]);
  });
});

describe("argument parsing", () => {
  it("accepts the documented flags and defaults", () => {
    const opts = parseLoadArgs(["--sqlite", "copy.db", "--target", "local", "--dry-run"]);
    expect(opts.target).toBe("local");
    expect(opts.dryRun).toBe(true);
    expect(opts.allowAny).toBe(false);
    expect(opts.seed).toBe(20261202);
  });

  it("refuses --allow-any-dump-dir with prod, and a missing or unknown target", () => {
    expect(() => parseLoadArgs(["--sqlite", "a.db", "--target", "prod", "--allow-any-dump-dir"])).toThrow(/only valid/);
    expect(() => parseLoadArgs(["--target", "local"])).toThrow(/--sqlite/);
    expect(() => parseLoadArgs(["--sqlite", "a.db", "--target", "staging"])).toThrow(/local or prod/);
  });
});
