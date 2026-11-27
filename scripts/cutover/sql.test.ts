import { describe, expect, it } from "vitest";
import {
  authUserColumns,
  batchRows,
  buildInsert,
  dollarQuote,
  fkOrder,
  jsonbLiteral,
  orphanSql,
  pageSql,
  pickDollarTag,
  planColumns,
  plainColumns,
  quoteIdent,
  sequenceResetSql,
  truncateSql,
  type TargetColumn,
} from "./lib/sql";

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
    { name: "id", generated: false },
    { name: "email", generated: false },
    { name: "confirmed_at", generated: true },
    { name: "created_at", generated: false },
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

  it("quotes identifiers", () => {
    expect(quoteIdent('we"ird')).toBe('"we""ird"');
  });

  it("builds an insert that uses replica mode inside begin and commit", () => {
    const sqlText = buildInsert("todaily", "profiles", plainColumns(["id", "username"]), "$jx$[]$jx$::jsonb");
    expect(sqlText.split("\n")[0]).toBe("begin;");
    expect(sqlText).toContain("set local session_replication_role = replica;");
    expect(sqlText).toContain('insert into "todaily"."profiles" ("id", "username") overriding system value');
    expect(sqlText).toContain('select r."id", r."username" from jsonb_populate_recordset(null::"todaily"."profiles", $jx$[]$jx$::jsonb) as r;');
    expect(sqlText.trim().endsWith("commit;")).toBe(true);
  });

  it("refuses an insert with no columns", () => {
    expect(() => buildInsert("todaily", "profiles", [], "$j$[]$j$::jsonb")).toThrow(/no insertable columns/);
  });
});

describe("auth.users insert", () => {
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

describe("batching", () => {
  it("splits by row count", () => {
    const batches = batchRows([1, 2, 3, 4, 5], 2, 1_000_000);
    expect(batches).toEqual([[1, 2], [3, 4], [5]]);
  });

  it("splits by bytes and keeps an oversized row alone", () => {
    const big = "x".repeat(100);
    const batches = batchRows([big, "y", big], 1000, 60);
    expect(batches).toEqual([[big], ["y"], [big]]);
  });

  it("returns no batches for no rows", () => {
    expect(batchRows([])).toEqual([]);
  });
});

describe("SQL builders", () => {
  it("pages with order and offset", () => {
    expect(pageSql("public", "results", '"id"', 5000, 10000)).toContain(
      'from "public"."results" t order by "id" limit 5000 offset 10000',
    );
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

  it("resets a sequence to the maximum value", () => {
    const text = sequenceResetSql("todaily", "groups", "id");
    expect(text).toContain("pg_get_serial_sequence('\"todaily\".\"groups\"', 'id')");
    expect(text).toContain('coalesce(max("id"), 1), max("id") is not null)');
  });

  it("truncates auth and todaily tables in one transaction", () => {
    const text = truncateSql(["users", "identities"], ["profiles"]);
    expect(text.startsWith("begin;")).toBe(true);
    expect(text).toContain('truncate table "auth"."users", "auth"."identities" cascade;');
    expect(text).toContain('truncate table "todaily"."profiles" restart identity cascade;');
    expect(text.endsWith("commit;")).toBe(true);
  });
});
