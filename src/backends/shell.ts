import { parse, print, type Assign } from "sh-syntax";
import shSyntax from "sh-syntax/package.json" with { type: "json" };
import { baseName } from "../classes.ts";
import type { Backend } from "../backend.ts";

function refuseCarriageReturn(text: string): void {
  const index = text.indexOf("\r");
  if (index !== -1) {
    const line = text.slice(0, index).split("\n").length;
    throw new Error(
      `line ${line} holds a carriage return byte (0x0D), which sh-syntax reads as a blank and bash as part of a word`,
    );
  }
}

// Bash can learn that an array is associative at runtime. The shell printer
// parses its subscripts as arithmetic even when their spaces are key bytes.
async function subscriptRanges(bytes: Buffer, path: string) {
  const tree = await parse(bytes.toString("utf8"), { filepath: path });
  const pending: unknown[] = [tree];
  const ranges: { start: number; end: number }[] = [];
  while (pending.length) {
    const node = pending.pop();
    if (!node || typeof node !== "object") continue;
    // Assign, ArrayElem and ParamExp share this field in sh-syntax's AST.
    const { index } = node as Partial<Pick<Assign, "index">>;
    if (index) {
      // The node's byte span omits surrounding blanks, which also belong to
      // the key. Start at its parsed limits to skip quotes or nested brackets.
      const start = bytes.lastIndexOf(0x5b, index.start - 1);
      const close = bytes.indexOf(0x5d, index.end);
      if (start < 0 || close < 0)
        throw new Error("cannot locate a shell array subscript");
      ranges.push({ start, end: close + 1 });
    }
    // Expansion, Slice and Replace also contain words, without a type tag.
    for (const child of Object.values(node)) {
      if (child && typeof child === "object") pending.push(child);
    }
  }
  // Comparing the outermost byte ranges also covers nested indices, without
  // repeatedly comparing the same bytes in a deeply nested expression.
  ranges.sort((a, b) => a.start - b.start);
  let end = 0;
  return ranges.filter((range) => {
    if (range.start < end) return false;
    end = range.end;
    return true;
  });
}

async function checkSubscripts(
  original: string,
  formatted: string,
  path: string,
): Promise<void> {
  if (original === formatted || !original.includes("[")) return;
  const before = Buffer.from(original);
  const after = Buffer.from(formatted);
  const oldRanges = await subscriptRanges(before, path);
  const newRanges = await subscriptRanges(after, path);
  if (oldRanges.length !== newRanges.length) {
    throw new Error("formatting changes the number of shell array subscripts");
  }
  for (const [i, old] of oldRanges.entries()) {
    const next = newRanges[i]!;
    if (
      !before
        .subarray(old.start, old.end)
        .equals(after.subarray(next.start, next.end))
    ) {
      const line = before.toString("utf8", 0, old.start).split("\n").length;
      throw new Error(
        `line ${line}: formatting would change a shell array subscript; quote associative keys or write arithmetic with its intended spacing`,
      );
    }
  }
}

export const shellBackend: Backend = {
  name: "shell",
  version: shSyntax.version,
  async claims(source, text = "") {
    if (source.path.endsWith(".sh") || source.path.endsWith(".bash"))
      return true;
    if (baseName(source.path).includes(".")) return false;
    return /^#![ \t]*(?:(?:\/usr)?\/bin\/|\/usr\/bin\/env[ \t]+(?:-S[ \t]+)?)(?:sh|bash)(?:[ \t\r\n]|$)/.test(
      text,
    );
  },
  async format(text, source) {
    refuseCarriageReturn(text);
    const formatted = await print(text, { filepath: source.path });
    await checkSubscripts(text, formatted, source.path);
    return formatted;
  },
};
