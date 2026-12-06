import { createHash } from "node:crypto";
import type { Backend } from "../backend.ts";

export function racketBackend(
  root: string,
  module: string,
  bytes: Uint8Array,
): Backend {
  return {
    name: "racket",
    version: `sha256:${createHash("sha256").update(bytes).digest("hex")}`,
    async claims(source) {
      return source.path.endsWith(".rkt");
    },
    async format(text, source) {
      const result = Bun.spawnSync(["racket", module, "--stdin", source.path], {
        cwd: root,
        stdin: new TextEncoder().encode(text),
        stdout: "pipe",
        stderr: "pipe",
        maxBuffer: Infinity,
      });
      if (result.exitCode !== 0 || result.signalCode) {
        throw new Error(
          result.stderr.toString().trim() ||
            `racket exited with ${result.signalCode ?? result.exitCode}`,
        );
      }
      return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
        result.stdout,
      );
    },
  };
}
