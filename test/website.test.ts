import { expect, test } from "bun:test";
import { existsSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { makeRepository, read, runFormatter } from "./scratch.ts";

const tools = join(import.meta.dir, "fixtures/website/node_modules");
const profile = ["--profile", "website"];
const source = [
  "import { zebra, alpha } from './local';",
  "import { render } from 'solid-js/web';",
  "import { createSignal } from 'solid-js';",
  'export const Card = <div class="p-4 bg-workplace-probe flex mx-2" />;',
].join("\n");
const expected = [
  "import { createSignal } from 'solid-js';",
  "import { render } from 'solid-js/web';",
  "import { alpha, zebra } from './local';",
  "",
  'export const Card = <div class="mx-2 flex bg-workplace-probe p-4" />;',
  "",
].join("\n");

function repository() {
  return makeRepository({
    "src/App.css":
      "@import 'tailwindcss';\n@theme { --color-workplace-probe: #fafafa; }\n",
    "src/deep/probe.tsx": source,
    "outside.ts": "const outside=1",
    ".prettierrc": '{"plugins":["deliberately-absent-plugin"],"semi":false}',
  });
}

test("ordinary mode needs no website dependencies and the profile fails cleanly without them", () => {
  const root = repository();
  expect(runFormatter(root, ["check", "src/deep"]).exitCode).toBe(1);
  const missing = runFormatter(root, ["write", ...profile, "src"]);
  expect(missing.exitCode).toBe(2);
  expect(missing.stderr).toContain("prettier@3.10.2");
  expect(read(root, "src/deep/probe.tsx")).toBe(source);
});

test.skipIf(!existsSync(tools))(
  "website profile preserves import and stylesheet-specific Tailwind ordering from a subdirectory",
  () => {
    const root = repository();
    symlinkSync(tools, join(root, "node_modules"), "dir");
    const cwd = join(root, "src/deep");
    const args = [...profile, "--", "."];
    expect(runFormatter(cwd, ["check", ...args]).exitCode).toBe(1);
    const written = runFormatter(cwd, ["write", ...args]);
    expect(written.stderr).toBe("");
    expect(written.exitCode).toBe(0);
    expect(read(root, "src/deep/probe.tsx")).toBe(expected);
    expect(read(root, "outside.ts")).toBe("const outside=1");
    expect(runFormatter(cwd, ["check", ...args]).exitCode).toBe(0);
  },
);
