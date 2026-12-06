import { expect, test } from "bun:test";
import { chmodSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  makeRepository,
  read,
  runFormatter,
  scratchDirectory,
} from "./scratch.ts";

test("an explicitly selected Racket printer receives tracked source and reports its identity", () => {
  const root = makeRepository({
    printer: "rules",
    "src/a.rkt": "lower\n",
    ".formatterignore": "fixtures/\n",
    "fixtures/b.rkt": "keep",
  });
  const bin = scratchDirectory();
  const racket = join(bin, "racket");
  writeFileSync(
    racket,
    '#!/bin/sh\n[ "$1" = "$PWD/printer" ] && [ "$2" = "--stdin" ] && [ "$3" = "src/a.rkt" ] || exit 3\ntr "a-z" "A-Z"\n',
  );
  chmodSync(racket, 0o755);
  const env = {
    PATH: `${bin}:${dirname(process.execPath)}:${process.env["PATH"]}`,
  };
  const inactive = runFormatter(root, ["check", "--json", "src"], env);
  expect(JSON.parse(inactive.stdout).unformatted[".rkt"]).toBe(1);
  const args = ["--racket-printer", "printer", "--json", "src", "fixtures"];
  const result = runFormatter(root, ["check", ...args], env);
  expect(result.exitCode).toBe(1);
  expect(JSON.parse(result.stdout).backends.racket).toBe(
    `sha256:${new Bun.CryptoHasher("sha256").update("rules").digest("hex")}`,
  );
  expect(read(root, "src/a.rkt")).toBe("lower\n");
  expect(runFormatter(root, ["write", ...args], env).exitCode).toBe(0);
  expect(read(root, "src/a.rkt")).toBe("LOWER\n");
  expect(read(root, "fixtures/b.rkt")).toBe("keep");
  expect(runFormatter(root, ["check", ...args], env).exitCode).toBe(0);
});

test("an untracked implementation or a printer refusal prevents writes", () => {
  const root = makeRepository({
    printer: "rules",
    "src/a.rkt": "source",
    "other.json": '{"x":1}',
  });
  writeFileSync(join(root, "untracked"), "not admitted");
  expect(
    runFormatter(root, ["write", "--racket-printer", "untracked"]).exitCode,
  ).toBe(2);
  const bin = scratchDirectory();
  writeFileSync(
    join(bin, "racket"),
    '#!/bin/sh\nprintf "rejected source" >&2\nexit 1\n',
  );
  chmodSync(join(bin, "racket"), 0o755);
  const rejected = runFormatter(
    root,
    ["write", "--racket-printer", "printer", "--json"],
    { PATH: `${bin}:${dirname(process.execPath)}:${process.env["PATH"]}` },
  );
  expect(rejected.exitCode).toBe(2);
  expect(JSON.parse(rejected.stdout).failed[0].message).toContain(
    "rejected source",
  );
  expect(read(root, "other.json")).toBe('{"x":1}');
  expect(read(root, "src/a.rkt")).toBe("source");
});
