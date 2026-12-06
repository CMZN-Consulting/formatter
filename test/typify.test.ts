import { expect, test } from "bun:test";
import { chmodSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  git,
  makeRepository,
  read,
  runFormatter,
  scratchDirectory,
} from "./scratch.ts";

const declaration = `#lang typify

declare : Catalog
version : 1
file : books/<shelf>/list.typify
is : shelf = /[a-z]+/
is : word = /[A-Za-z]+/
term : item : word
form : item : <word>
does : item <word>
example : item : Maple
end!
`;
const binding = [
  "--typify-program",
  "catalog.typify",
  "Catalog",
  "books/first/list.typify",
];

function stub(version: string): string {
  const path = join(scratchDirectory(), "typify");
  writeFileSync(
    path,
    `#!/bin/sh
if [ "$1" = --version ]; then echo "${version}"; exit; fi
[ "$1" = fmt ] && [ "$2" = -- ] || exit 9
shift 2
if [ "$#" -eq 1 ]; then cat -- "$1"; exit; fi
[ "$1" = catalog.typify ] && [ "$2" = Catalog ] && [ "$3" = books/first/list.typify ] && [ -f "$1" ] || exit 8
sed 's/item:/item :/' "$3"
`,
  );
  chmodSync(path, 0o700);
  return path;
}

function repository(): string {
  return makeRepository({
    "catalog.typify": declaration,
    "books/first/list.typify": "item: Maple\n",
  });
}

test("forwards the declared language and preserves the program's relative path", () => {
  const root = repository();
  const env = { FORMATTER_TYPIFY: stub("1.0.1") };
  const path = "books/first/list.typify";
  const before = read(root, path);
  const check = runFormatter(root, ["check", "--json", ...binding], env);
  expect(check.exitCode).toBe(1);
  expect(JSON.parse(check.stdout).changed).toEqual([path]);
  expect(read(root, path)).toBe(before);
  expect(runFormatter(root, ["write", ...binding], env).exitCode).toBe(0);
  expect(read(root, path)).toBe("item : Maple\n");
  expect(runFormatter(root, ["check", ...binding], env).exitCode).toBe(0);
});

test("tool absence and incompatible versions refuse every repository write", () => {
  const missing = join(scratchDirectory(), "absent");
  for (const executable of [missing, stub("1.0.0")]) {
    const root = makeRepository({
      "catalog.typify": declaration,
      "file.json": '{"a":1}',
    });
    const result = runFormatter(root, ["write", "--json"], {
      FORMATTER_TYPIFY: executable,
    });
    expect(result.exitCode).toBe(2);
    expect(JSON.parse(result.stdout).failed[0].backend).toBe("typify");
    expect(read(root, "file.json")).toBe('{"a":1}');
    expect(
      runFormatter(root, ["check", "file.json"], { FORMATTER_TYPIFY: missing })
        .exitCode,
    ).toBe(1);
  }
});

test("program bindings refuse untracked, ignored, or linked declarations and duplicate mappings", () => {
  const root = repository();
  git(root, ["rm", "--cached", "catalog.typify"]);
  expect(runFormatter(root, ["check", ...binding]).exitCode).toBe(2);
  git(root, ["add", "catalog.typify"]);
  writeFileSync(join(root, ".formatterignore"), "catalog.typify\n");
  git(root, ["add", ".formatterignore"]);
  expect(runFormatter(root, ["check", ...binding]).stderr).toContain(
    "tracked, unignored regular file",
  );
  const linked = makeRepository({
    "catalog.typify": { link: "real" },
    real: declaration,
    "books/first/list.typify": "item : Maple\n",
  });
  expect(runFormatter(linked, ["check", ...binding]).stderr).toContain(
    "tracked, unignored regular file",
  );
  expect(
    runFormatter(repository(), ["check", ...binding, ...binding]).stderr,
  ).toContain("once");
});

const installed = process.env["FORMATTER_TEST_TYPIFY"];
test.skipIf(!installed)(
  "pinned native Typify canonicalizes both a declaration and a path-bound program",
  () => {
    const root = repository();
    writeFileSync(
      join(root, "catalog.typify"),
      declaration.replace("version : 1", "version: 1"),
    );
    const env = { FORMATTER_TYPIFY: installed! };
    const check = runFormatter(root, ["check", "--json", ...binding], env);
    expect([check.exitCode, JSON.parse(check.stdout).failed]).toEqual([1, []]);
    expect(JSON.parse(check.stdout).changed).toEqual([
      "books/first/list.typify",
      "catalog.typify",
    ]);
    expect(runFormatter(root, ["write", ...binding], env).exitCode).toBe(0);
    expect(read(root, "catalog.typify")).toBe(declaration);
    expect(read(root, "books/first/list.typify")).toBe("item : Maple\n");
    expect(runFormatter(root, ["check", ...binding], env).exitCode).toBe(0);
    expect(
      runFormatter(root, ["check", "books/first/list.typify"], env).exitCode,
    ).toBe(2);
  },
  30_000,
);

test("frozen fixtures and plain checkouts do not need an installed Typify", () => {
  const root = makeRepository({
    ".formatterignore": "frozen/\n",
    "frozen/data.typify": "deliberately malformed\n",
    "source.md": "# Source\n",
  });
  const result = runFormatter(root, ["check", "--json"], {
    FORMATTER_TYPIFY: "/missing-tool",
  });
  expect(result.exitCode).toBe(0);
  expect(JSON.parse(result.stdout).classes.ignored).toBe(1);
});

test("paths and declaration bindings work from a subdirectory", () => {
  const root = repository();
  const cwd = join(root, "books/first");
  const env = { FORMATTER_TYPIFY: stub("1.0.1") };
  const relative = [
    "--typify-program",
    "../../catalog.typify",
    "Catalog",
    "list.typify",
    "list.typify",
  ];
  expect(runFormatter(cwd, ["write", ...relative], env).exitCode).toBe(0);
  expect(read(root, "books/first/list.typify")).toBe("item : Maple\n");
});
