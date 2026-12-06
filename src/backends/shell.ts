import { print } from "sh-syntax";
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
    return print(text, { filepath: source.path });
  },
};
