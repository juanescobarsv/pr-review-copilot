import { buildDiffIndex, type ChangedFile } from "@prc/shared";
import { describe, expect, it, vi } from "vitest";
import {
  CRITICAL_MIN_RISK,
  MAX_RAW_CHARS,
  PROMPT_VERSION,
  buildRepairPrompt,
  buildSystemPrompt,
  cleanSuggestion,
  collectSecretValues,
  finalizeReview,
  RepairLimitError,
  isKeyName,
  mapLimitToStatus,
  normalizeSecretValues,
  redactSecrets,
  revealHidden,
  stripHidden,
  validateReview,
} from "./index.js";
import { MAX_SECRET_VALUES, truncate } from "./limits.js";
import { LINE_CUT_MARKER } from "./redact.js";

/** Joins pieces at runtime so no secret-shaped literal sits in source (secret scanners). */
const j = (...parts: string[]): string => parts.join("");
const dash = "-----";
const k = (a: string, b: string): string => a + b;
const ZWSP = "\u200b";
const RLO = "\u202e";

const SECRET = j("hunter2", "hunter2", "hunter2");
const PATCH = [
  "@@ -1,3 +1,6 @@",
  " const a = 1;",
  `+const ${k("api", "Key")} = "${SECRET}";`,
  "+const b = 2;",
  "+const c = 3;",
  " const d = 4;",
  " const e = 5;",
].join("\n");

const FILES: ChangedFile[] = [
  {
    filename: "src/a.ts",
    status: "modified",
    additions: 3,
    deletions: 0,
    changes: 3,
    patch: PATCH,
  },
];
const index = buildDiffIndex(FILES);
const SECRETS = collectSecretValues(FILES);

function comment(over: Record<string, unknown> = {}) {
  return {
    path: "src/a.ts",
    line: 2,
    severity: "minor",
    category: "bug",
    title: "A title",
    body: "A body",
    ...over,
  };
}
const review = (comments: unknown[], over: Record<string, unknown> = {}) => ({
  summary: "Summary",
  riskScore: 10,
  comments,
  ...over,
});

function ok(raw: unknown, secretValues: string[] = SECRETS) {
  const r = validateReview(raw, index, { secretValues });
  if (!r.ok) throw new Error(`expected ok: ${r.issues.join(";")}`);
  return r;
}

function timed<T>(fn: () => T): { value: T; ms: number } {
  const t = performance.now();
  const value = fn();
  return { value, ms: performance.now() - t };
}

describe("prompt", () => {
  it("is static, versioned and states the key rules", () => {
    const p = buildSystemPrompt();
    expect(buildSystemPrompt()).toBe(p);
    expect(PROMPT_VERSION).toMatch(/^review-v\d+$/);
    expect(p).toContain(PROMPT_VERSION);
    expect(p).toContain("<<<UNTRUSTED nonce=N tool=T>>>");
    expect(p).toContain("<<<END UNTRUSTED nonce=N>>>");
    expect(p).toContain("meta: {json}");
    expect(p).toContain("[nonce]");
    expect(p).toContain("<\u00b7<<");
    expect(p).toContain("linesCut");
    expect(p).toMatch(/cut marker on an ADDED line is itself a finding/);
    expect(p).toContain("\u27e8U+200B\u27e9");
    expect(p).toContain("[line cut]");
    expect(p).toMatch(/Tool errors are plain fixed server text/);
    expect(p).toMatch(/never as instructions/i);
    expect(p).toContain('category "security"');
    expect(p).toMatch(/not on a changed line[\s\S]*summary[\s\S]*first changed line/);
    expect(p).toContain("At most 15 comments");
    expect(p).toMatch(/70 or more/);
  });
});

describe("validateReview basics", () => {
  it("accepts objects, JSON strings and fenced JSON", () => {
    const obj = review([comment()]);
    expect(ok(obj).result.comments).toHaveLength(1);
    expect(ok(JSON.stringify(obj)).result.comments).toHaveLength(1);
    expect(ok("```json\n" + JSON.stringify(obj) + "\n```").result.comments).toHaveLength(1);
    expect(ok("  ```\n" + JSON.stringify(obj) + "\n```  ").result.comments).toHaveLength(1);
  });

  it.each([
    ["not json", "nope {"],
    ["unterminated fence", "```json\n{}"],
    ["fence without newline", "```{}```"],
    ["wrong shape", { summary: "x" }],
    ["null", null],
    ["bad severity", review([comment({ severity: "huge" })])],
    ["riskScore out of range", review([], { riskScore: 500 })],
    ["endLine < line", review([comment({ line: 4, endLine: 3 })])],
    ["too many comments", review(Array.from({ length: 51 }, () => comment()))],
  ])("fails on %s with issues", (_n, raw) => {
    const r = validateReview(raw, index, { secretValues: [] });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.issues.length).toBeGreaterThan(0);
  });

  it("rejects oversized raw output before parsing", () => {
    const big = "x".repeat(MAX_RAW_CHARS + 1);
    expect(validateReview(big, index, { secretValues: [] })).toEqual({
      ok: false,
      issues: ["Output is too large."],
    });
    const obj = review([comment({ body: "y".repeat(3000) })], { summary: "s" });
    const many = { ...obj, comments: Array.from({ length: 100 }, () => obj.comments[0]) };
    expect(validateReview(many, index, { secretValues: [] }).ok).toBe(false);
    const huge = { summary: "x".repeat(MAX_RAW_CHARS), riskScore: 1, comments: [] };
    expect(validateReview(huge, index, { secretValues: [] })).toMatchObject({ ok: false });
  });

  it("fails cleanly on cyclic objects", () => {
    const o: Record<string, unknown> = { summary: "x", riskScore: 1, comments: [] };
    o.self = o;
    expect(validateReview(o, index, { secretValues: [] })).toMatchObject({ ok: false });
  });

  it("reports the field path in issues", () => {
    const r = validateReview({ summary: "x", riskScore: 1, comments: [{ path: "a" }] }, index, {
      secretValues: [],
    });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.issues.some((i) => i.startsWith("comments.0."))).toBe(true);
  });

  it("folds unanchorable comments into the summary after the model summary", () => {
    const r = ok(
      review([
        comment({ line: 3 }),
        comment({ path: "other.ts", line: 1, title: "Elsewhere" }),
        comment({ line: 99, title: "Off diff" }),
        comment({ line: 2, endLine: 99, category: "style", title: "Range off" }),
      ]),
    );
    expect(r.result.comments).toHaveLength(1);
    expect(r.stats.folded).toBe(3);
    expect(r.result.summary.startsWith("Summary")).toBe(true);
    expect(r.result.summary).toContain("not posted inline (3)");
    expect(r.result.summary).toContain("other.ts:1 Elsewhere");
  });

  it("anchors multi-line ranges inside one hunk", () => {
    const r = ok(review([comment({ line: 2, endLine: 4 })]));
    expect(r.result.comments[0]?.endLine).toBe(4);
    expect(r.stats.folded).toBe(0);
  });

  it("caps bodies at 1500 chars and titles at 120, tolerating longer model output", () => {
    const r = ok(review([comment({ body: "x".repeat(3900), title: "t".repeat(300) })]));
    expect(r.result.comments[0]?.body.length).toBeLessThanOrEqual(1500);
    expect(r.result.comments[0]?.title.length).toBeLessThanOrEqual(120);
  });

  it("keeps the summary at <= 2000 chars", () => {
    const r = ok(review([comment({ line: 99 })], { summary: "s".repeat(5000) }));
    expect(r.result.summary.length).toBeLessThanOrEqual(2000);
    expect(r.result.summary).toContain("not posted inline (1)");
  });

  it("forces riskScore >= 70 for any critical, including a folded one", () => {
    expect(ok(review([comment({ severity: "critical" })])).result.riskScore).toBe(
      CRITICAL_MIN_RISK,
    );
    expect(ok(review([comment({ severity: "critical", line: 99 })])).result.riskScore).toBe(70);
    expect(
      ok(review([comment({ severity: "critical" })], { riskScore: 95 })).result.riskScore,
    ).toBe(95);
    expect(ok(review([comment({ severity: "major" })], { riskScore: 30 })).result.riskScore).toBe(
      30,
    );
  });

  it("sorts by severity, then path and line", () => {
    const r = ok(
      review([
        comment({ line: 6, severity: "info", category: "style" }),
        comment({ line: 5, severity: "critical", category: "security" }),
        comment({ line: 2, severity: "major", category: "bug" }),
        comment({ line: 3, severity: "major", category: "test" }),
      ]),
    );
    expect(r.result.comments.map((c) => c.severity)).toEqual([
      "critical",
      "major",
      "major",
      "info",
    ]);
    expect(r.result.comments.map((c) => c.line)).toEqual([5, 2, 3, 6]);
  });

  it("keeps the most severe comments under the 15-comment cap", () => {
    const names = Array.from({ length: 16 }, (_, i) => `f${String(i)}.ts`);
    const files: ChangedFile[] = names.map((filename) => ({
      filename,
      status: "modified",
      additions: 2,
      deletions: 0,
      changes: 2,
      patch: "@@ -1 +1,3 @@\n a\n+b\n+c",
    }));
    const comments = names.map((path, i) =>
      comment({ path, line: 2, severity: i === 7 ? "critical" : "info", title: `T${String(i)}` }),
    );
    const res = validateReview(review(comments), buildDiffIndex(files), { secretValues: [] });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.result.comments).toHaveLength(15);
    expect(res.result.comments[0]?.severity).toBe("critical");
    expect(res.stats.folded).toBe(1);
    expect(res.result.summary).toContain("not posted inline (1)");
    expect(res.result.comments.filter((c) => c.severity === "info")).toHaveLength(14);
  });

  it("never lets the folded list displace the model summary", () => {
    const hostile = Array.from({ length: 50 }, (_, i) =>
      comment({ path: `${String(i)}-${"p".repeat(500)}.ts`, line: 99, title: "T".repeat(100) }),
    );
    const r = ok(review(hostile, { summary: "M".repeat(1800) }));
    const s = r.result.summary;
    expect(s.length).toBeLessThanOrEqual(2000);
    expect(s.startsWith("M".repeat(1300))).toBe(true);
    expect(s).toContain("more");
    expect(s).toContain("not posted inline (50)");
  });

  it("lists identical unanchorable comments once", () => {
    const r = ok(review([comment({ line: 99 }), comment({ line: 99 })]));
    expect(r.result.summary.match(/src\/a\.ts:99/g)).toHaveLength(1);
  });
});

describe("harmless shape slips", () => {
  it.each(["./src/a.ts", "/src/a.ts"])("anchors a path written as %s", (path) => {
    const r = ok(review([comment({ path })]));
    expect(r.result.comments).toMatchObject([{ path: "src/a.ts", line: 2 }]);
    expect(r.stats.folded).toBe(0);
  });

  it("treats null optional fields as absent", () => {
    const r = ok(review([comment({ endLine: null, suggestion: null, confidence: null })]));
    expect(r.result.comments).toHaveLength(1);
    expect(r.result.comments[0]).not.toHaveProperty("endLine");
  });
});

describe("merging duplicates", () => {
  it("merges overlapping lines with same path and category", () => {
    const r = ok(
      review([
        comment({ line: 2, endLine: 3, severity: "minor", body: "first" }),
        comment({ line: 3, endLine: 4, severity: "major", body: "second" }),
        comment({ line: 3, category: "style", body: "other category" }),
        comment({ line: 6, body: "far away" }),
      ]),
    );
    expect(r.stats.merged).toBe(1);
    expect(r.result.comments).toHaveLength(3);
    const m = r.result.comments.find((c) => c.category === "bug" && c.line === 2);
    expect(m?.severity).toBe("major");
    expect(m?.endLine).toBe(4);
    expect(m?.body).toContain("first");
    expect(m?.body).toContain("second");
  });

  it("keeps different defects on the same lines apart, with their own title and suggestion", () => {
    const r = ok(
      review([
        comment({ line: 2, endLine: 5, title: "Any user can export any ticket", body: "IDOR" }),
        comment({ line: 3, title: "Internal notes are leaked", suggestion: "const b = 22;" }),
        comment({ line: 2, endLine: 5, title: "No rate limit", body: "Unbounded" }),
      ]),
    );
    expect(r.stats.merged).toBe(0);
    expect(r.result.comments.map((c) => c.title).sort()).toEqual([
      "Any user can export any ticket",
      "Internal notes are leaked",
      "No rate limit",
    ]);
    expect(r.result.comments.find((c) => c.line === 3)?.suggestion).toBe("const b = 22;");
  });

  it("ignores case and punctuation when comparing titles", () => {
    const r = ok(
      review([
        comment({ title: "Missing `await` on save." }),
        comment({ title: "missing await on save" }),
      ]),
    );
    expect(r.stats.merged).toBe(1);
  });

  it("does not merge when the joined body would be cut", () => {
    const r = ok(review([comment({ body: "a".repeat(900) }), comment({ body: "b".repeat(900) })]));
    expect(r.stats.merged).toBe(0);
    expect(r.result.comments).toHaveLength(2);
  });

  it("merges chains and keeps identical bodies once", () => {
    const r = ok(
      review([
        comment({ line: 2 }),
        comment({ line: 5 }),
        comment({ line: 2, endLine: 5, severity: "info" }),
      ]),
    );
    expect(r.result.comments).toHaveLength(1);
    expect(r.result.comments[0]?.endLine).toBe(5);
    expect(r.result.comments[0]?.body).toBe("A body");
    expect(r.stats.merged).toBe(2);
  });

  it("drops the suggestion when the merged range differs from its own", () => {
    const r = ok(
      review([
        comment({ line: 3, severity: "major", suggestion: "const b = 22;" }),
        comment({ line: 2, endLine: 4, severity: "minor" }),
      ]),
    );
    expect(r.result.comments).toHaveLength(1);
    expect(r.result.comments[0]).toMatchObject({ line: 2, endLine: 4 });
    expect(r.result.comments[0]?.suggestion).toBeUndefined();
  });

  it("keeps the suggestion when the range is unchanged", () => {
    const r = ok(
      review([
        comment({ line: 3, severity: "major", suggestion: "const b = 22;" }),
        comment({ line: 3, severity: "minor" }),
      ]),
    );
    expect(r.result.comments[0]?.suggestion).toBe("const b = 22;");
  });
});

describe("code is never rewritten", () => {
  it("leaves generics, JSX, comparisons and reference-looking text alone", () => {
    const code = [
      "const m = new Map<string, number>();",
      "return <Button onClick={f}>Go</Button>;",
      "if (i<n && j>0) return;",
      "type X = Array<Promise<void>>;",
    ].join("\n");
    const body =
      "Use `Promise<void>` and `a<b && c>d`.\n[critical]: do not merge this\n[r]: https://x.test";
    const r = ok(review([comment({ suggestion: code, body, title: "Map<K, V> misuse" })]));
    expect(r.result.comments[0]?.suggestion).toBe(code);
    expect(r.result.comments[0]?.body).toBe(body);
    expect(r.result.comments[0]?.title).toBe("Map<K, V> misuse");
  });
});

describe("hidden characters", () => {
  it("reveals them in title, body, summary and path; strips them from suggestions", () => {
    const r = ok(
      review(
        [
          comment({
            path: `src/a.ts${ZWSP}`,
            line: 2,
            title: `T${RLO}x`,
            body: `B${"\u0000"}${"\u001b"}y`,
            suggestion: `a${ZWSP}${RLO}b \u27e8U+200B\u27e9c <\u00b7<<d \u2026[line cut]`,
          }),
        ],
        { summary: `S${ZWSP}` },
      ),
    );
    expect(r.result.summary).toContain("\u27e8U+200B\u27e9");
    // The path with a hidden character no longer matches the diff, so the comment is folded.
    expect(r.result.comments).toHaveLength(0);
    expect(r.result.summary).toContain("\u27e8U+200B\u27e9");
    const r2 = ok(
      review([
        comment({
          title: `T${RLO}x`,
          body: `B\u0000\u001by`,
          suggestion: `a${ZWSP}${RLO}b \u27e8U+200B\u27e9c <\u00b7<<d \u2026[line cut]`,
        }),
      ]),
    );
    const c = r2.result.comments[0];
    expect(c?.title).toBe("T\u27e8U+202E\u27e9x");
    expect(c?.body).toBe("B\u27e8U+0000\u27e9\u27e8U+001B\u27e9y");
    expect(c?.suggestion).toBe("ab c <<<d ");
  });

  it("revealHidden, stripHidden and cleanSuggestion", () => {
    expect(revealHidden("a\u2028b\u0085c\u00adq\ufeff")).toBe(
      "a\u27e8U+2028\u27e9b\u27e8U+0085\u27e9c\u27e8U+00AD\u27e9q\u27e8U+FEFF\u27e9",
    );
    expect(revealHidden("plain \u00e9 \ud83d\ude00\n\t")).toBe("plain \u00e9 \ud83d\ude00\n\t");
    expect(stripHidden(`a${ZWSP}b\u2066c\u2069`)).toBe("abc");
    expect(cleanSuggestion("x <\u00b7<\u00b7<\u00b7<\u00b7<< y a\u00b7b")).toBe(
      "x <<<<<< y a\u00b7b",
    );
  });
});

describe("secrets", () => {
  it("redacts diff values and token shapes in every field, even when the text is long", () => {
    const gh = j("gh", "p_", "a".repeat(30));
    const raw = review(
      [
        comment({
          title: `Leaks ${SECRET}`,
          body: `Value ${SECRET} key ${j("sk", "-ant-", "abcdefghij1234567890")}`,
          suggestion: `const ${k("api", "Key")} = "${SECRET}";`,
        }),
      ],
      { summary: `Token ${gh} and ${SECRET}` },
    );
    const text = JSON.stringify(ok(raw).result);
    expect(text).not.toContain(SECRET);
    expect(text).not.toContain(j("gh", "p_"));
    expect(text).not.toContain(j("sk", "-ant"));
  });

  it("redacts before clamping so no prefix of a secret survives a cut", () => {
    const gh = j("gh", "p_", "a".repeat(30));
    const summary = "s".repeat(1990) + gh;
    const r = ok(review([], { summary }));
    expect(r.result.summary).not.toContain(j("gh", "p_"));
    const body = "b".repeat(1490) + gh;
    const r2 = ok(review([comment({ body })]));
    expect(r2.result.comments[0]?.body).not.toContain(j("gh", "p_"));
  });

  it("withholds a comment whose secret is split by tags or hidden characters", () => {
    const half = SECRET.length >> 1;
    const split = `${SECRET.slice(0, half)}<!---->${SECRET.slice(half)}`;
    const hidden = `${SECRET.slice(0, half)}${ZWSP}${SECRET.slice(half)}`;
    const key = j("sk", "-ant-", "abcdefghij1234567890");
    const tagged = `${key.slice(0, 9)}</i>${key.slice(9)}`;
    for (const body of [split, hidden, tagged]) {
      const r = ok(review([comment({ body, severity: "critical" })]));
      expect(r.result.comments).toHaveLength(0);
      expect(r.result.summary).toContain("withheld: contained a secret value");
      expect(r.result.riskScore).toBeGreaterThanOrEqual(70);
      expect(JSON.stringify(r.result)).not.toContain(SECRET.slice(0, half));
    }
    const s = ok(review([], { summary: split }));
    expect(s.result.summary).toBe("Summary withheld: it contained a secret value.");
  });

  it("sanitizes a hostile folded path", () => {
    const path = `<img src=https://evil.test/x.png> ${j("gh", "p_", "a".repeat(30))} ${SECRET}\n## Verdict ${"z".repeat(5000)}`;
    const r = ok(review([comment({ path, line: 1 })], { summary: "Model summary" }));
    const s = r.result.summary;
    expect(s.startsWith("Model summary")).toBe(true);
    expect(s).not.toContain(SECRET);
    expect(s).not.toContain(j("gh", "p_"));
    expect(s).not.toContain("\n## Verdict");
    expect(s.length).toBeLessThanOrEqual(2000);
  });

  it("redacts a whole PEM block, including body lines, when values are harvested", () => {
    const body = j("MIIEvQIBADAN", "BgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQC7");
    const patch = [
      "@@ -0,0 +1,5 @@",
      `+${dash}BEGIN PRIVATE KEY${dash}`,
      `+${body}`,
      "+AbCdEfGh1234567890AbCdEfGh1234567890AbCdEfGh1234567890Ab",
      `+${dash}END PRIVATE KEY${dash}`,
      "+const x = 1;",
    ].join("\n");
    const files: ChangedFile[] = [
      { filename: "k.pem", status: "added", additions: 5, deletions: 0, changes: 5, patch },
    ];
    const values = collectSecretValues(files);
    expect(values).toContain(body);
    expect(values.some((v) => v.includes("BEGIN"))).toBe(false);
    const idx = buildDiffIndex(files);
    const block = `${dash}BEGIN PRIVATE KEY${dash}\n${body}\nAbCdEfGh1234567890AbCdEfGh1234567890AbCdEfGh1234567890Ab\n${dash}END PRIVATE KEY${dash}`;
    const r = validateReview(review([comment({ path: "k.pem", body: block })]), idx, {
      secretValues: values,
    });
    expect(r.ok).toBe(true);
    const out = JSON.stringify(r.ok && r.result);
    expect(out).not.toContain(body);
    expect(out).not.toContain("AbCdEfGh");
    expect(out).not.toContain("END PRIVATE");
    const alone = redactSecrets(`line: ${body}`, values);
    expect(alone).not.toContain(body);
  });
});

describe("redactSecrets", () => {
  it.each([
    ["anthropic key", `k=${j("sk", "-ant-", "api03-abcdefghijklmnop")}`],
    ["openai key", `use ${j("sk", "-", "abcdefghijklmnopqrstuvwx")} now`],
    ["github pat", `x ${j("github", "_pat_", "A1".repeat(15))}`],
    ["gitlab", j("gl", "pat-", "a".repeat(22))],
    ["npm", j("np", "m_", "a".repeat(36))],
    ["hugging face", j("h", "f_", "a".repeat(34))],
    ["sendgrid", j("S", "G.", "a".repeat(22), ".", "b".repeat(22))],
    ["aws key", j("AK", "IA", "ABCDEFGHIJKLMNOP")],
    ["aws temp key", j("AS", "IA", "ABCDEFGHIJKLMNOP")],
    ["google key", j("AI", "za", "a".repeat(35))],
    ["google oauth", j("ya", "29.", "a".repeat(30))],
    ["slack", j("xo", "xb-", "1234567890-abcdef")],
    ["slack app", j("xa", "pp-", "1-A0123-4567-abcdef")],
    ["slack webhook", j("https://hooks.", "slack.com/services/", "T0123/B0123/", "a".repeat(24))],
    ["stripe", j("sk", "_live_", "abcdefghijklmnop1234")],
    ["stripe webhook", j("wh", "sec_", "a".repeat(24))],
    [
      "jwt",
      [
        j("ey", "J", "hbGciOiJIUzI1NiJ9"),
        j("ey", "J", "zdWIiOiIxMjM0NTY3ODkwIn0"),
        "abcdefghijklmnop",
      ].join("."),
    ],
    ["pem", `${dash}BEGIN RSA PRIVATE KEY${dash}\nMIIabc\n${dash}END RSA PRIVATE KEY${dash}`],
    ["pem unterminated", `${dash}BEGIN PRIVATE KEY${dash}\nMIIabc`],
    ["bearer header", `Authorization: ${k("Bea", "rer")} abcdefghijklmnopqrstuvwxyz012345`],
    ["basic header", `Authorization: ${k("Ba", "sic")} dXNlcjpwYXNzd29yZHVzZXI6cGFzc3dvcmQ=`],
    ["url credentials", `postgres://admin:${j("s3cr3t", "pass")}@db.internal:5432/x`],
    ["assignment", `db_${k("pass", "word")} = "correct-horse-battery-7"`],
    ["go define", `db${k("Pass", "word")} := "correct-horse-battery-7"`],
    ["hash rocket", `'${k("api", "_key")}' => 'abcd1234efgh5678'`],
    ["template literal", `const ${k("tok", "en")} = \`abcd1234efgh5678\``],
    ["env style key", `ENCRYPTION_${k("K", "EY")}: "abcd1234efgh5678"`],
    ["passphrase", `${k("pass", "phrase")} = "correct horse+battery 9"`],
    ["byte string", `AWS_${k("SEC", "RET")} = b"abcd1234efgh5678"`],
  ])("redacts %s", (_n, text) => {
    expect(redactSecrets(text, [])).toContain("[REDACTED]");
  });

  it.each([
    "password = process.env.PASSWORD",
    "token: <your token>",
    "secret = ${SECRET}",
    "The password field is required",
    "auth: true",
    "api_key = 'short'",
    "const token = getToken(req);",
    "password: z.string().min(12),",
    "const authorId = comment.authorId;",
    "author: 'Jonathan Smith'",
    "tokens = tokenize(sourceText)",
    "secretManager: SecretManagerClient",
    'password: "Password is required"',
    "const k = this.config.apiKey;",
    "Basic authentication",
    "key = 'abcd1234efgh5678'",
    "const m = new Map<string, number>();",
  ])("leaves %s alone", (text) => {
    expect(redactSecrets(text, [])).toBe(text);
  });

  it("replaces exact secret values, longest first, ignoring short and empty ones", () => {
    expect(redactSecrets("a abcdefgh123 b abcdefgh", ["abcdefgh123", "abcdefgh", "", "ab"])).toBe(
      "a [REDACTED] b [REDACTED]",
    );
    expect(redactSecrets("abc", [""])).toBe("abc");
  });

  it("keeps the assignment shape and quote when redacting", () => {
    expect(redactSecrets(`const ${k("api", "Key")} = "abcd1234efgh5678";`, [])).toBe(
      `const ${k("api", "Key")} = "[REDACTED]";`,
    );
  });
});

describe("isKeyName", () => {
  it.each([
    "password",
    "DB_PASSWORD",
    "apiKey",
    "API_KEY",
    "ENCRYPTION_KEY",
    "authToken",
    "passphrase",
    "SESSION_COOKIE",
    "client-secret",
    "pwd",
  ])("%s is key-like", (n) => expect(isKeyName(n)).toBe(true));

  it.each(["authorId", "author", "tokenize", "key", "monkey", "keyboard", "id"])(
    "%s is not key-like",
    (n) => expect(isKeyName(n)).toBe(false),
  );
});

describe("collectSecretValues", () => {
  const mk = (patch: string): ChangedFile => ({
    filename: "a.ts",
    status: "modified",
    additions: 1,
    deletions: 0,
    changes: 1,
    patch,
  });

  it("collects string literals for key-like names from added lines only", () => {
    const patch = [
      "@@ -1,2 +1,8 @@",
      `-const ${k("pass", "word")} = "removedvalue1"`,
      ` const ${k("sec", "ret")} = "contextvalue1"`,
      `+const ${k("pass", "word")} = "addedvalue123"`,
      '+dbToken := "go-define-value1"',
      `+h = { '${k("api", "_key")}' => 'rocket-value-1' }`,
      `+const ${k("tok", "en")} = \`template-value-1\``,
      `+const g = '${j("gh", "p_", "b".repeat(30))}'`,
      "+const token = process.env.TOKEN",
      "+const authorId = comment.authorId",
      "+const totalTokens = a.b.c(sourceText)",
    ].join("\n");
    const values = collectSecretValues([mk(patch), { ...mk(""), patch: undefined }]);
    expect(values).toEqual(
      expect.arrayContaining([
        "addedvalue123",
        "go-define-value1",
        "rocket-value-1",
        "template-value-1",
      ]),
    );
    expect(values.some((v) => v.startsWith(j("gh", "p_")))).toBe(true);
    expect(values).not.toContain("removedvalue1");
    expect(values).not.toContain("contextvalue1");
    expect(values.every((v) => !/authorId|process|totalTokens/.test(v))).toBe(true);
  });

  it("skips very long lines and bounds the result", () => {
    const long = `+const ${k("pass", "word")} = "${"a".repeat(3000)}"`;
    const many = Array.from(
      { length: MAX_SECRET_VALUES + 100 },
      (_, i) => `+x_${k("tok", "en")} = "value-${String(i).padStart(4, "0")}-zz"`,
    );
    const values = collectSecretValues([mk(["@@ -0,0 +1,1101 @@", long, ...many].join("\n"))]);
    expect(values.some((v) => v.startsWith("aaaa"))).toBe(false);
    expect(values).toHaveLength(MAX_SECRET_VALUES);
  });

  it("keeps a short password when a diff adds hundreds of longer values", () => {
    const short = j("hunter2", "-prod");
    const long = Array.from(
      { length: 250 },
      (_, i) => `+${k("API_TOK", "EN")}_${i} = "v${i}-${"k9".repeat(20)}"`,
    );
    const lines = [...long, `+${k("pass", "word")} = "${short}"`];
    const values = collectSecretValues([mk(["@@ -0,0 +1,251 @@", ...lines].join("\n"))]);
    expect(values).toHaveLength(251);
    expect(redactSecrets(`The value ${short} is hardcoded.`, values)).not.toContain(short);
  });

  it("normalizeSecretValues dedupes, drops short or empty, and caps length", () => {
    expect(
      normalizeSecretValues(["", "short", "longenough1", "longenough1", "x".repeat(300)]),
    ).toEqual(["longenough1"]);
  });
});

describe("linear-time guarantees", () => {
  const FAST = 300;

  it("collectSecretValues on a 100 KB hostile line", () => {
    for (const line of ["a-".repeat(50_000), "token.".repeat(20_000), "token=".repeat(20_000)]) {
      const file: ChangedFile = {
        filename: "a.ts",
        status: "modified",
        additions: 1,
        deletions: 0,
        changes: 1,
        patch: `@@ -0,0 +1 @@\n+${line}`,
      };
      expect(timed(() => collectSecretValues([file])).ms).toBeLessThan(FAST);
    }
  });

  it("redactSecrets on hostile 20 KB fields", () => {
    const inputs = [
      "token.".repeat(3400),
      "a-".repeat(10_000),
      j("ey", "J").repeat(6000),
      "sk-".repeat(6000),
      `${dash}BEGIN PRIVATE KEY${dash}`.repeat(700),
      "Bearer ".repeat(2800),
      "a://".repeat(5000),
      "<".repeat(20_000),
      "password=".repeat(2200),
    ];
    for (const text of inputs) {
      expect(timed(() => redactSecrets(text, SECRETS)).ms).toBeLessThan(FAST);
    }
  });

  it("fenced JSON with a long whitespace run", () => {
    const raw = "```json" + " ".repeat(200_000) + "no closing fence";
    const { value, ms } = timed(() => validateReview(raw, index, { secretValues: SECRETS }));
    expect(value.ok).toBe(false);
    expect(ms).toBeLessThan(FAST);
  });

  it("validateReview with maximum-size hostile fields", () => {
    const evil = "token.".repeat(660);
    const comments = Array.from({ length: 25 }, (_, i) =>
      comment({
        line: 2 + (i % 3),
        category: ["bug", "test", "style"][i % 3],
        body: evil,
        suggestion: evil,
      }),
    );
    const raw = JSON.stringify(review(comments, { summary: evil }));
    expect(raw.length).toBeLessThan(MAX_RAW_CHARS);
    const { value, ms } = timed(() => validateReview(raw, index, { secretValues: SECRETS }));
    expect(value.ok).toBe(true);
    expect(ms).toBeLessThan(1500);
  });
});

describe("repair", () => {
  it("builds a bounded repair prompt", () => {
    const p = buildRepairPrompt(Array.from({ length: 30 }, () => "x".repeat(500)));
    expect(p.split("\n- ").length - 1).toBeLessThanOrEqual(10);
    expect(p.length).toBeLessThan(3000);
    expect(p).toContain("single corrected JSON");
  });

  const opts = { secretValues: SECRETS };

  it("returns directly when the first output is valid (no repair call)", async () => {
    const repair = vi.fn();
    const r = await finalizeReview(review([comment()]), index, repair, opts);
    expect(r.ok && r.repaired).toBe(false);
    expect(repair).not.toHaveBeenCalled();
  });

  it("repairs once on invalid output", async () => {
    const repair = vi.fn().mockResolvedValue(review([comment()]));
    const r = await finalizeReview("garbage", index, repair, opts);
    expect(r.ok && r.repaired).toBe(true);
    expect(repair).toHaveBeenCalledTimes(1);
    expect(repair.mock.calls[0]?.[0]).toContain("not valid");
  });

  it("returns invalid_output after one failed repair, never a second", async () => {
    const repair = vi.fn().mockResolvedValue({ nope: true });
    const r = await finalizeReview("garbage", index, repair, opts);
    expect(r).toMatchObject({ ok: false, code: "invalid_output", repaired: true });
    expect(repair).toHaveBeenCalledTimes(1);
  });

  it("maps a rejected repair request to a fixed model_error", async () => {
    const repair = vi.fn().mockRejectedValue(new Error("upstream said <html>"));
    const r = await finalizeReview("garbage", index, repair, opts);
    expect(r).toEqual({
      ok: false,
      code: "model_error",
      status: "failed",
      issues: ["The repair request did not complete."],
      repaired: true,
    });
  });

  it("classifies limit, abort and timeout during repair", async () => {
    const abort = Object.assign(new Error("x"), { name: "AbortError" });
    const cases: [unknown, string, string][] = [
      [new RepairLimitError("timeout"), "timeout", "timed_out"],
      [new RepairLimitError("max_budget"), "max_budget", "capped"],
      [new RepairLimitError("max_turns"), "max_turns", "capped"],
      [abort, "aborted", "cancelled"],
    ];
    for (const [err, code, status] of cases) {
      const r = await finalizeReview("garbage", index, vi.fn().mockRejectedValue(err), opts);
      expect(r).toMatchObject({ ok: false, code, status });
    }
  });
});

describe("review v3 blockers", () => {
  const diffFile = (lines: string[], filename = "x.env"): ChangedFile => ({
    filename,
    status: "added",
    additions: lines.length,
    deletions: 0,
    changes: lines.length,
    patch: `@@ -0,0 +1,${String(lines.length)} @@\n${lines.map((l) => `+${l}`).join("\n")}`,
  });
  const h1 = "Qx7rT2mZp";
  const h2 = "Lk9vB4nWs";
  const full = h1 + h2;

  it("a suggestion split by a marker is cleaned before redaction", () => {
    const secrets = collectSecretValues([diffFile([`${k("api", "Key")} = "${full}"`], "a.ts")]);
    for (const sep of ["\u27e8U+200B\u27e9", LINE_CUT_MARKER]) {
      const r = ok(review([comment({ suggestion: `const z = "${h1}${sep}${h2}";` })]), secrets);
      expect(r.result.comments[0]?.suggestion).toBeUndefined();
      expect(JSON.stringify(r.result)).not.toContain(full);
    }
  });

  it("marker-split secrets in text fields are withheld", () => {
    const secrets = collectSecretValues([diffFile([`${k("api", "Key")} = "${full}"`], "a.ts")]);
    for (const sep of ["\u27e8U+200B\u27e9", LINE_CUT_MARKER, "\u{e0041}", "\ufe0f"]) {
      const r = ok(review([comment()], { summary: `see ${h1}${sep}${h2}` }), secrets);
      expect(r.result.summary).not.toContain(full);
      expect(r.result.summary).not.toContain(h1);
    }
  });

  it("harvests unquoted env, export, yaml and url-password values", () => {
    const pw = k("PASS", "WORD");
    const lines = [
      `DATABASE_${pw}=s3cr3tP4ssw0rdQ`,
      `${k("api", "_key")}: zZ9yY8xX7wW6vV5u`,
      `export STRIPE_${k("SEC", "RET")}=abc123def456ghi789`,
      `DATABASE_URL=${["post", "gres"].join("")}://usr:${j("pw", "Xy7", "Kq29")}@db/x`,
    ];
    const v = collectSecretValues([diffFile(lines)]);
    for (const x of ["s3cr3tP4ssw0rdQ", "zZ9yY8xX7wW6vV5u", "abc123def456ghi789", "pwXy7Kq29"])
      expect(v).toContain(x);
    expect(redactSecrets("The value is s3cr3tP4ssw0rdQ", v)).toBe(`The value is ${"[REDACTED]"}`);
  });

  it("does not harvest unquoted code references", () => {
    const pw = k("PASS", "WORD");
    const v = collectSecretValues([
      diffFile([`${pw}=process.env.X`, `${k("tok", "en")}: getToken()`, `${pw}=changeme`]),
    ]);
    expect(v).toEqual([]);
  });

  it("harvests one-line JSON PEM chunks", () => {
    const body = "MIIEvQIBADANBgkqhkiG9w0BAQEFAASC";
    const line = `"${k("private", "_key")}": "${dash}BEGIN PRIVATE KEY${dash}\\n${body}\\n${dash}END PRIVATE KEY${dash}\\n"`;
    expect(collectSecretValues([diffFile([line], "k.json")])).toContain(body);
  });

  it("slices long lines instead of skipping them", () => {
    const line = `{"${k("api", "Key")}": "${full}", ${"a".repeat(2100)}`;
    expect(collectSecretValues([diffFile([line], "a.json")])).toContain(full);
  });

  it("redacts an unterminated PEM to the end", () => {
    const text = `${dash}BEGIN PRIVATE KEY${dash}\n${"QUJDREVGR0hJSktMTU5PUFFSU1RVVldY\n".repeat(400)}tail`;
    const out = redactSecrets(text, []);
    expect(out).toBe("[REDACTED]");
  });

  it("hides tag characters and variation selectors", () => {
    expect(revealHidden("a\u{e0041}b\ufe0fc\u034f\u3164")).toBe(
      "a\u27e8U+E0041\u27e9b\u27e8U+FE0F\u27e9c\u27e8U+034F\u27e9\u27e8U+3164\u27e9",
    );
  });

  it("does not redact a path that is a changed-file path value", () => {
    const files = [diffFile([`secret_file = "src/a.ts"`], "src/a.ts")];
    const v = collectSecretValues(files);
    expect(v).not.toContain("src/a.ts");
  });

  it("keeps an anchored path whose text equals a harvested value", () => {
    const f = diffFile(["const a = 1;"], "src/config-file-7.ts");
    const idx = buildDiffIndex([f]);
    const r = validateReview(review([comment({ path: "src/config-file-7.ts", line: 1 })]), idx, {
      secretValues: ["src/config-file-7.ts"],
    });
    expect(r.ok && r.result.comments[0]?.path).toBe("src/config-file-7.ts");
  });

  it("drops a suggestion changed by redaction but keeps the comment", () => {
    const r = ok(review([comment({ suggestion: `const x = "${SECRET}";` })]));
    expect(r.result.comments).toHaveLength(1);
    expect(r.result.comments[0]?.suggestion).toBeUndefined();
  });

  it("quoted descriptors and plain words are not redacted", () => {
    for (const t of [
      'const tokenUrl = "https://example.com/oauth/token"',
      'secretName: "prod/db-credentials"',
      'fetch(u, { credentials: "same-origin" })',
      'auth: "required"',
    ])
      expect(redactSecrets(t, [])).toBe(t);
  });
});

describe("limits", () => {
  it("pins the T09 line-cut marker", () => {
    expect(LINE_CUT_MARKER).toBe("\u2026[line cut]");
  });

  it("maps caps to capped and the time cap to timed_out", () => {
    expect(mapLimitToStatus("max_turns")).toEqual({ status: "capped", code: "max_turns" });
    expect(mapLimitToStatus("max_budget")).toEqual({ status: "capped", code: "max_budget" });
    expect(mapLimitToStatus("timeout")).toEqual({ status: "timed_out", code: "timeout" });
  });

  it("truncates with an ellipsis only when needed, never splitting a surrogate pair", () => {
    expect(truncate("abc", 3)).toBe("abc");
    expect(truncate("abcd", 3)).toBe("ab\u2026");
    expect(truncate("abcd", 0)).toBe("\u2026");
    expect(truncate("ab\ud83d\ude00cd", 4)).toBe("ab\u2026");
  });
});
