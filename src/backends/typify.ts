import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join } from "node:path";
import type { Backend } from "../backend.ts";

const version = "1.0.1";
let verified: string | undefined;

function invoke(executable: string, args: string[], cwd: string): Buffer {
  const result = Bun.spawnSync([executable, ...args], {
    cwd,
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
    maxBuffer: Infinity,
  });
  if (result.exitCode !== 0 || result.signalCode) {
    throw new Error(
      result.stderr.toString().trim() ||
        `typify exited with ${result.signalCode ?? result.exitCode}`,
    );
  }
  return result.stdout;
}

function executable(cwd: string): string {
  const override = process.env["FORMATTER_TYPIFY"];
  if (override && !isAbsolute(override))
    throw new Error("FORMATTER_TYPIFY must be an absolute executable path");
  const path = override || Bun.which("typify");
  if (!path)
    throw new Error(
      `install Typify ${version} on PATH or set FORMATTER_TYPIFY to its executable`,
    );
  if (path !== verified) {
    const reported = invoke(path, ["--version"], cwd)
      .toString()
      .trim()
      .split(/\s+/)[0];
    if (reported !== version)
      throw new Error(
        `expected Typify ${version}, got ${reported || "an empty version"} from ${path}`,
      );
    verified = path;
  }
  return path;
}

export const typifyBackend: Backend = {
  name: "typify",
  version,
  async claims(source) {
    return source.path.endsWith(".typify");
  },
  async format(text, source) {
    // Typify binds captures in program file templates against the repository-relative
    // path. Recreate that path while passing only the bytes read by the plan.
    const scratch = mkdtempSync(join(tmpdir(), "formatter-typify-"));
    try {
      const binary = executable(scratch);
      const put = (path: string, bytes: string | Uint8Array) => {
        const target = join(scratch, path);
        mkdirSync(dirname(target), { recursive: true });
        writeFileSync(target, bytes);
      };
      put(source.path, text);
      const args = ["fmt", "--"];
      if (source.program) {
        const { declarations, language } = source.program;
        put(declarations.path, declarations.bytes);
        args.push(declarations.path, language);
      }
      args.push(source.path);
      return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
        invoke(binary, args, scratch),
      );
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }
  },
};
