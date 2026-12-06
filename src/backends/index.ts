import type { FormatterBackend } from "../backend.ts";
import { prettierBackend } from "./prettier.ts";
import { ruffBackend } from "./ruff.ts";
import { shellBackend } from "./shell.ts";
import { typifyBackend } from "./typify.ts";
import { zigBackend } from "./zig.ts";

export const backends: readonly FormatterBackend[] = [
  prettierBackend,
  ruffBackend,
  shellBackend,
  typifyBackend,
  zigBackend,
];
