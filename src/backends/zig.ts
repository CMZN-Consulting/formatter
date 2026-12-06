import type { ByteBackend } from "../backend.ts";

const version = "0.17.0";
let verified: string | undefined;

function invoke(
  executable: string,
  args: string[],
  input?: Uint8Array,
): Buffer {
  const result = Bun.spawnSync([executable, ...args], {
    stdin: input ?? "ignore",
    stdout: "pipe",
    stderr: "pipe",
    maxBuffer: Infinity,
  });
  if (result.exitCode !== 0 || result.signalCode) {
    throw new Error(
      result.stderr.toString().trim() ||
        `zig exited with ${result.signalCode ?? result.exitCode}`,
    );
  }
  return result.stdout;
}

export const zigBackend: ByteBackend = {
  name: "zig",
  version,
  async claims(source) {
    return source.path.endsWith(".zig") || source.path.endsWith(".zon");
  },
  async formatBytes(bytes, source) {
    const executable = Bun.which("zig");
    if (!executable) throw new Error(`install Zig ${version} on PATH`);
    if (verified !== executable) {
      const actual = invoke(executable, ["version"]).toString().trim();
      if (actual !== version) {
        throw new Error(
          `expected Zig ${version}, got ${actual || "an empty version"} from ${executable}`,
        );
      }
      verified = executable;
    }
    const args = ["fmt", "--stdin", "--color", "off"];
    if (source.path.endsWith(".zon")) args.push("--zon");
    return invoke(executable, args, bytes);
  },
};
