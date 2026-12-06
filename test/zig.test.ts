import { expect, test } from "bun:test";
import { chmodSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  makeRepository,
  read,
  runFormatter,
  scratchDirectory,
  writeTree,
} from "./scratch.ts";

const compiler = Bun.which("zig");
const nativeTest = test.skipIf(!compiler);

nativeTest(
  "Zig and ZON match native directory formatting byte for byte",
  () => {
    const sources = {
      "src/main.zig": "const out_of_range:u8=9999;\r\n",
      "src/build.zig.zon": '.{.name="hello",.version="1.0",}\n',
      "src/wide.zig": Buffer.from("\uFEFFconst b=2;\n", "utf16le"),
      "src/comment.zig": Buffer.concat([
        Buffer.from("const a=1; // "),
        Buffer.from([255, 10]),
      ]),
      "src/skip.sh": "echo  unchanged\n",
      ".formatterignore": "*\n!*/\n!*.zig\n!*.zon\n",
    };
    const working = makeRepository(sources);
    const reference = scratchDirectory();
    writeTree(reference, sources);
    const expected = Bun.spawnSync([compiler!, "fmt", "src"], {
      cwd: reference,
    });
    expect(expected.exitCode).toBe(0);
    const check = runFormatter(working, ["check", "--json", "src"]);
    expect(check.exitCode).toBe(1);
    expect(JSON.parse(check.stdout).backends.zig).toBe("0.17.0");
    expect(runFormatter(working, ["write", "src"]).exitCode).toBe(0);
    for (const path of Object.keys(sources)) {
      expect(readFileSync(join(working, path))).toEqual(
        readFileSync(join(reference, path)),
      );
    }
    expect(runFormatter(working, ["check", "src"]).exitCode).toBe(0);
  },
);

nativeTest(
  "both syntax errors and embedded NUL prevent any pending writes",
  () => {
    const root = makeRepository({
      "src/valid.zig": "const a=1;",
      "bad.zon": "const a=1;",
      "nul.zig": "const x=1; // \0\n",
    });
    const result = runFormatter(root, ["write", "--json"]);
    expect(result.exitCode).toBe(2);
    const failures = JSON.parse(result.stdout).failed;
    expect(failures.map((item: { path: string }) => item.path)).toEqual([
      "bad.zon",
      "nul.zig",
    ]);
    for (const item of failures) {
      expect(item.backend).toBe("zig");
      expect(item.message).toMatch(/:1:\d+: error:/);
    }
    expect(read(root, "src/valid.zig")).toBe("const a=1;");
  },
);

test("Zig is required only for Zig source and the pinned version is enforced", () => {
  const root = makeRepository({ "source.zig": "const a=1;", "doc.md": "ok\n" });
  const bin = scratchDirectory();
  const fake = join(bin, "zig");
  writeFileSync(
    fake,
    "#!/bin/sh\n[ \"$1\" = version ] || exit 99\nprintf '0.17.1\\n'\n",
  );
  chmodSync(fake, 0o755);
  const env = {
    PATH: `${bin}:${dirname(process.execPath)}:${process.env["PATH"]}`,
  };
  expect(runFormatter(root, ["check", "doc.md"], env).exitCode).toBe(0);
  const result = runFormatter(root, ["write", "--json", "source.zig"], env);
  expect(result.exitCode).toBe(2);
  expect(JSON.parse(result.stdout).failed[0].message).toContain(
    "expected Zig 0.17.0, got 0.17.1",
  );
  expect(read(root, "source.zig")).toBe("const a=1;");
});
