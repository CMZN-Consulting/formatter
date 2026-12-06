import {
  accessSync,
  constants,
  lstatSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { SetError } from "./git.ts";
import type { Change, InputSnapshot } from "./plan.ts";

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function sameBytes(left: Uint8Array, right: Uint8Array): boolean {
  return Buffer.from(left).equals(right);
}

// Every target is checked before the first byte is written: it must be
// writable, and it must still hold the bytes that were formatted. A file that
// someone edited since is never written over.
export function writeChanges(
  changes: readonly Change[],
  inputs: readonly InputSnapshot[] = [],
): void {
  for (const change of changes) {
    try {
      accessSync(change.absolute, constants.W_OK);
    } catch (error) {
      throw new SetError(`${change.path}: not writable: ${messageOf(error)}`);
    }
  }
  for (const input of inputs) verifyInput(input, false);
  for (const change of changes) verifyInput(change, true);
  for (const change of changes) {
    writeFileSync(change.absolute, change.bytes);
  }
}

function verifyInput(change: InputSnapshot, target: boolean): void {
  let current: Uint8Array;
  try {
    const stats = lstatSync(change.absolute);
    if (!stats.isFile()) {
      throw new Error("no longer a regular file");
    }
    if (target && stats.nlink > 1) {
      throw new Error(`it now has ${stats.nlink} hard links`);
    }
    current = readFileSync(change.absolute);
  } catch (error) {
    throw new SetError(
      `${change.path}: could not be read again before writing: ${messageOf(error)}; nothing was written`,
    );
  }
  if (!sameBytes(current, change.original)) {
    throw new SetError(
      `${change.path}: changed on disk after it was read; nothing was written`,
    );
  }
}
