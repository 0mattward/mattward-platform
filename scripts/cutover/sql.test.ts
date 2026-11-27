import { describe, expect, it } from "vitest";
import {
  authUserColumns,
  buildLoadScript,
  dollarQuote,
  exportSelectList,
  fkOrder,
  insertStatement,
  jsonbLiteral,
  maxSingleTxBytes,
  orphanSql,
  pageSql,
  pickDollarTag,
  planColumns,
  plainColumns,
  quoteIdent,
  schemaProblems,
  truncateStatements,
  typeProblems,
  type TargetColumn,
} from "./lib/sql";

describe("empty source tables", () => {
  const target: TargetColumn[] = [
    { name: "id", generated: false, required: true },
    { name: "action", generated: false, required: true },
  ];

  it("does not report a NOT NULL column as blocking when the table has no rows in the dump", () => {
    const plan = planColumns(target, new Set<string>());
    expect(plan.blocking).toEqual(["action", "id"]);
    expect(schemaProblems("todaily.admin_audit", plan, [], true)).toEqual([]);
  });

  it("still reports blocking columns for a table that has rows", () => {
    const plan = planColumns(target, new Set<string>());
    expect(schemaProblems("todaily.admin_audit", plan, [], false)[0]).toContain("action");
  });

  it("still reports dropped source keys for an empty table", () => {
    const plan = planColumns(target, new Set(["id", "action", "surprise"]));
    expect(schemaProblems("todaily.admin_audit", plan, [], true)).toEqual([
      "todaily.admin_audit: source columns the target lacks: surprise",
    ]);
  });
});

describe("column types", () => {
  const target = new Map([
    ["id", "uuid"],
    ["amount", "numeric"],
    ["status", "game_status"],
  ]);

  it("passes when every shared column has the same type", () => {
    expect(
      typeProblems(
        "todaily.results",
        [
          { name: "id", type: "uuid" },
          { name: "amount", type: "numeric" },
        ],
        target,
      ),
    ).toEqual([]);
  });

  it("fails naming the column and both types when they differ", () => {
    expect(typeProblems("todaily.games", [{ name: "status", type: "text" }], target)).toEqual([
      "todaily.games: column types differ: status (source text, target game_status)",
    ]);
  });

  it("ignores source columns the target does not have (the dropped check reports those)", () => {
    expect(typeProblems("todaily.games", [{ name: "gone", type: "text" }], target)).toEqual([]);
  });

  it("reports every differing column in one message", () => {
    const problems = typeProblems(
      "todaily.games",
      [
        { name: "id", type: "text" },
        { name: "amount", type: "integer" },
      ],
      target,
    );
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain("id (source text, target uuid)");
    expect(problems[0]).toContain("amount (source integer, target numeric)");
  });
});

describe("dollar quoting", () => {
  it("picks a tag that does not occur in the payload", () => {
    const seq = ["aa", "bb"];
    const random = () => seq.shift() ?? "cc";
    // The payload contains "$jaa", so the first candidate is rejected.
    expect(pickDollarTag('{"x":"$jaa"}', random)).toBe("jbb");
  });

  it("rejects a tag when the payload ends with a prefix of the closing delimiter", () => {
    const seq = ["aa", "bb"];
    const random = () => seq.shift() ?? "cc";
    expect(pickDollarTag("text ends with $jaa", random)).toBe("jbb");
  });

  it("wraps the payload unchanged", () => {
    const payload = '[{"a":"it\'s $$ quoted"}]';
    const quoted = dollarQuote(payload, () => "f00d");
    expect(quoted).toBe(`$jf00d$${payload}$jf00d$`);
  });

  it("builds a jsonb literal", () => {
    expect(jsonbLiteral([{ id: 1 }], () => "ab")).toBe('$jab$[{"id":1}]$jab$::jsonb');
  });
});

describe("fkOrder", () => {
  it("puts parents before children", () => {
    const order = fkOrder(
      ["results", "games", "profiles", "group_members", "groups"],
      [
        { child: "results", parent: "profiles" },
        { child: "results", parent: "games" },
        { child: "group_members", parent: "groups" },
        { child: "group_members", parent: "profiles" },
      ],
    );
    const index = (t: string) => order.indexOf(t);
    expect(index("profiles")).toBeLessThan(index("results"));
    expect(index("games")).toBeLessThan(index("results"));
    expect(index("groups")).toBeLessThan(index("group_members"));
    expect(order).toHaveLength(5);
  });

  it("ignores self references and edges to unknown tables", () => {
    const order = fkOrder(["a", "b"], [
      { child: "a", parent: "a" },
      { child: "b", parent: "auth_users" },
      { child: "b", parent: "a" },
    ]);
    expect(order).toEqual(["a", "b"]);
  });

  it("throws on a cycle and names the tables", () => {
    expect(() =>
      fkOrder(["a", "b"], [
        { child: "a", parent: "b" },
        { child: "b", parent: "a" },
      ]),
    ).toThrow(/cycle among tables: a, b/);
  });
});

describe("column planning", () => {
  const target: TargetColumn[] = [
    { name: "id", generated: false, required: true },
    { name: "email", generated: false },
    { name: "confirmed_at", generated: true },
    { name: "created_at", generated: false, required: true },
  ];

  it("inserts only target columns present in the source, never generated ones", () => {
    const plan = planColumns(target, new Set(["id", "email", "confirmed_at", "unknown_col"]));
    expect(plan.columns).toEqual(["id", "email"]);
    expect(plan.dropped).toEqual(["confirmed_at", "unknown_col"]);
    expect(plan.missing).toEqual(["created_at"]);
  });

  it("keeps forced columns even when the source lacks them", () => {
    const plan = planColumns(target, new Set(["id"]), ["created_at"]);
    expect(plan.columns).toEqual(["id", "created_at"]);
    expect(plan.missing).toEqual(["email"]);
  });

  it("reports a missing NOT NULL column without default as blocking, and a nullable one as not", () => {
    const plan = planColumns(target, new Set(["email"]));
    expect(plan.blocking).toEqual(["created_at", "id"]);
    const optional = planColumns([{ name: "note", generated: false }], new Set<string>());
    expect(optional.blocking).toEqual([]);
    expect(optional.missing).toEqual(["note"]);
  });

  it("quotes identifiers", () => {
    expect(quoteIdent('we"ird')).toBe('"we""ird"');
  });
});

describe("schema problems", () => {
  it("is empty when the source only lacks columns with defaults", () => {
    const plan = planColumns(
      [
        { name: "id", generated: false, required: true },
        { name: "joined_on", generated: false },
      ],
      new Set(["id"]),
    );
    expect(schemaProblems("todaily.x", plan)).toEqual([]);
  });

  it("fails when the source has a column the target lacks, naming the column only", () => {
    const plan = planColumns([{ name: "id", generated: false }], new Set(["id", "new_col"]));
    expect(schemaProblems("todaily.x", plan)).toEqual(["todaily.x: source columns the target lacks: new_col"]);
  });

  it("fails when a required target column is missing from the source", () => {
    const plan = planColumns(
      [
        { name: "id", generated: false },
        { name: "must_have", generated: false, required: true },
      ],
      new Set(["id"]),
    );
    expect(schemaProblems("todaily.x", plan)[0]).toContain("must_have");
  });

  it("allows only the listed auth keys to be dropped", () => {
    const plan = planColumns(
      [
        { name: "id", generated: false },
        { name: "confirmed_at", generated: true },
      ],
      new Set(["id", "confirmed_at", "surprise"]),
    );
    expect(schemaProblems("auth.users", plan, ["confirmed_at"])).toEqual([
      "auth.users: source columns the target lacks: surprise",
    ]);
    expect(schemaProblems("auth.users", planColumns(plan.columns.map((c) => ({ name: c, generated: false })), new Set(["id"])), ["confirmed_at"])).toEqual([]);
  });
});

describe("auth.users columns", () => {
  const authTarget: TargetColumn[] = [
    "instance_id", "id", "aud", "role", "email", "encrypted_password", "email_confirmed_at",
    "confirmation_token", "recovery_token", "email_change_token_new", "email_change",
    "email_change_token_current", "reauthentication_token", "phone_change", "phone_change_token",
    "raw_app_meta_data", "raw_user_meta_data", "created_at", "updated_at", "is_anonymous",
  ].map((name) => ({ name, generated: false }));
  authTarget.push({ name: "confirmed_at", generated: true });

  it("forces instance_id and clears encrypted_password", () => {
    const { columns } = authUserColumns(authTarget, new Set(["id", "email", "encrypted_password"]));
    const byName = Object.fromEntries(columns.map((c) => [c.name, c.expr]));
    expect(byName.instance_id).toBe("'00000000-0000-0000-0000-000000000000'::uuid");
    expect(byName.encrypted_password).toBe("''");
  });

  it("coalesces the token columns to empty strings, never NULL", () => {
    const { columns } = authUserColumns(authTarget, new Set(["id", "email"]));
    const byName = Object.fromEntries(columns.map((c) => [c.name, c.expr]));
    for (const token of [
      "confirmation_token", "recovery_token", "email_change_token_new", "email_change",
      "email_change_token_current", "reauthentication_token", "phone_change", "phone_change_token",
    ]) {
      expect(byName[token]).toBe(`coalesce(r."${token}", '')`);
    }
  });

  it("never inserts the generated confirmed_at column", () => {
    const { columns, plan } = authUserColumns(authTarget, new Set(["id", "email", "confirmed_at"]));
    expect(columns.map((c) => c.name)).not.toContain("confirmed_at");
    expect(plan.dropped).toContain("confirmed_at");
  });
});

describe("one-transaction load", () => {
  it("wraps every statement in one begin and commit, with replica mode first", () => {
    const first = insertStatement("todaily", "profiles", plainColumns(["id", "username"]), "$jx$[]$jx$::jsonb");
    const second = insertStatement("auth", "users", plainColumns(["id"]), "$jy$[]$jy$::jsonb");
    const script = buildLoadScript([first, second]);
    const lines = script.split("\n");
    expect(lines[0]).toBe("begin;");
    expect(lines[1]).toBe("set local session_replication_role = replica;");
    expect(lines[lines.length - 1]).toBe("commit;");
    expect(script.match(/\bbegin;/g)).toHaveLength(1);
    expect(script.match(/\bcommit;/g)).toHaveLength(1);
    expect(script).toContain('insert into "todaily"."profiles" ("id", "username") overriding system value');
    expect(script).toContain('select r."id", r."username" from jsonb_populate_recordset(null::"todaily"."profiles", $jx$[]$jx$::jsonb) as r;');
    expect(script.indexOf('"auth"."users"')).toBeGreaterThan(script.indexOf("replica"));
  });

  it("refuses an insert with no columns, and an empty load", () => {
    expect(() => insertStatement("todaily", "profiles", [], "$j$[]$j$::jsonb")).toThrow(/no insertable columns/);
    expect(() => buildLoadScript([])).toThrow(/nothing to load/);
  });

  it("truncates auth and todaily tables for a forced local reload", () => {
    const statements = truncateStatements(["users", "identities"], ["profiles"]);
    expect(statements).toEqual([
      'truncate table "auth"."users", "auth"."identities" cascade;',
      'truncate table "todaily"."profiles" restart identity cascade;',
    ]);
    const script = buildLoadScript([...statements, "select 1;"]);
    expect(script.startsWith("begin;")).toBe(true);
  });

  it("reads MAX_SINGLE_TX_BYTES with an 8 MB default and rejects bad values", () => {
    expect(maxSingleTxBytes(undefined)).toBe(8 * 1024 * 1024);
    expect(maxSingleTxBytes("1000")).toBe(1000);
    expect(() => maxSingleTxBytes("0")).toThrow(/MAX_SINGLE_TX_BYTES/);
    expect(() => maxSingleTxBytes("8MB")).toThrow(/MAX_SINGLE_TX_BYTES/);
  });
});

describe("export SQL", () => {
  it("casts numeric and decimal columns to text and keeps the rest", () => {
    const list = exportSelectList([
      { name: "id", type: "uuid" },
      { name: "price", type: "numeric" },
      { name: "fee", type: "decimal" },
      { name: "note", type: "text" },
    ]);
    expect(list).toBe('"id", "price"::text as "price", "fee"::text as "fee", "note"');
  });

  it("refuses an empty column list", () => {
    expect(() => exportSelectList([])).toThrow(/no columns/);
  });

  it("pages with the select list, order and offset", () => {
    const text = pageSql("public", "results", '"id", "price"::text as "price"', '"id"', 1000, 2000);
    expect(text).toContain('select "id", "price"::text as "price" from "public"."results" order by "id" limit 1000 offset 2000');
    expect(text).toContain("to_jsonb(s)");
  });

  it("writes an orphan check that skips NULL keys", () => {
    const text = orphanSql({
      childSchema: "todaily",
      childTable: "results",
      childCols: ["user_id"],
      parentSchema: "todaily",
      parentTable: "profiles",
      parentCols: ["id"],
    });
    expect(text).toContain('where c."user_id" is not null');
    expect(text).toContain('not exists (select 1 from "todaily"."profiles" p where p."id" = c."user_id")');
  });
});
