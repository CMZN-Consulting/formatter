import { lstatSync, readFileSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import type { FormatterBackend, ProgramBinding, Source } from "./backend.ts";
import { backends } from "./backends/index.ts";
import { racketBackend } from "./backends/racket.ts";
import { websiteBackend, websiteStylesheet } from "./backends/website.ts";
import {
  baseName,
  decodeText,
  ignoreFileName,
  isLink,
  toolWritten,
  type ClassName,
} from "./classes.ts";
import {
  escapedOf,
  findRoot,
  ignoredPaths,
  selectedPaths,
  SetError,
  textOf,
  trackedEntries,
  type Entry,
} from "./git.ts";

export interface PlannedFile {
  readonly path: string;
  readonly className: ClassName;
  readonly backend?: string;
}

export interface InputSnapshot {
  readonly path: string;
  readonly absolute: string;
  readonly original: Uint8Array;
}

export interface Change extends InputSnapshot {
  readonly bytes: Uint8Array;
}

export interface Failure {
  readonly path: string;
  readonly backend: string;
  readonly message: string;
}

export interface Plan {
  readonly backends: readonly FormatterBackend[];
  readonly inputs: readonly InputSnapshot[];
  readonly root: string;
  readonly files: readonly PlannedFile[];
  readonly changes: readonly Change[];
  readonly failures: readonly Failure[];
}

const encoder = new TextEncoder();

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function lstatTracked(path: string, absolute: string) {
  try {
    return lstatSync(absolute);
  } catch (error) {
    throw new SetError(
      `${path}: tracked but not readable: ${messageOf(error)}`,
    );
  }
}

function checkDirectories(
  root: string,
  path: string,
  verified: Set<string>,
): void {
  const parts = path.split("/");
  for (let count = 1; count < parts.length; count += 1) {
    const directory = parts.slice(0, count).join("/");
    if (verified.has(directory)) {
      continue;
    }
    if (!lstatTracked(path, join(root, directory)).isDirectory()) {
      throw new SetError(
        `${path}: on disk, ${directory} is not a directory but a link or a file`,
      );
    }
    verified.add(directory);
  }
}

function checkIgnoreFile(root: string, entry: Entry): void {
  if (isLink(entry.mode)) {
    throw new SetError(
      `${ignoreFileName} is tracked as a link, and a link is never followed`,
    );
  }
  if (!lstatTracked(ignoreFileName, join(root, ignoreFileName)).isFile()) {
    throw new SetError(`${ignoreFileName} is not a regular file on disk`);
  }
}

// An ignore file that git does not track is not read, and a run that passed
// it over would format the files it names. The run stops instead.
function checkNoUntrackedIgnoreFile(root: string): void {
  try {
    lstatSync(join(root, ignoreFileName));
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      return;
    }
    throw new SetError(
      `${ignoreFileName}: could not be looked at: ${messageOf(error)}`,
    );
  }
  throw new SetError(
    `${ignoreFileName} stands at the top of the repository but git does not track it: add it with git add, or remove it`,
  );
}

function readTracked(source: Source): Uint8Array {
  if (!lstatTracked(source.path, source.absolute).isFile()) {
    throw new SetError(
      `${source.path}: tracked as a file but not a regular file on disk`,
    );
  }
  return readFileSync(source.absolute);
}

async function claimant(
  source: Source,
  text: string | undefined,
  available: readonly FormatterBackend[],
): Promise<FormatterBackend | undefined> {
  for (const backend of available) {
    if (
      (text !== undefined || "formatBytes" in backend) &&
      (await backend.claims(source, text))
    ) {
      return backend;
    }
  }
  return undefined;
}

function sameBytes(left: Uint8Array, right: Uint8Array): boolean {
  return (
    left.length === right.length &&
    left.every((byte, index) => byte === right[index])
  );
}

export interface TypifyProgram {
  readonly declarations: string;
  readonly language: string;
  readonly program: string;
}

function configureBackends(
  cwd: string,
  root: string,
  entries: readonly Entry[],
  ignored: ReadonlySet<string>,
  programs: readonly TypifyProgram[],
  racketPrinterPath?: string,
  website = false,
) {
  const bindings = new Map<string, ProgramBinding>();
  const snapshots = new Map<string, InputSnapshot>();
  let available = backends;
  if (!programs.length && !racketPrinterPath && !website)
    return { bindings, snapshots, available };
  const byKey = new Map(entries.map((entry) => [entry.key, entry]));
  const directories = new Set<string>();

  function tracked(path: string): string {
    const name = relative(root, resolve(cwd, path)).split(sep).join("/");
    const key = Buffer.from(name).toString("latin1");
    const entry = byKey.get(key);
    if (!entry || entry.unmerged || isLink(entry.mode) || ignored.has(key)) {
      throw new SetError(
        `${path}: the option needs a tracked, unignored regular file with a resolved index entry`,
      );
    }
    return name;
  }

  function snapshot(path: string): InputSnapshot {
    const known = snapshots.get(path);
    if (known) return known;
    checkDirectories(root, path, directories);
    const absolute = join(root, path);
    const input = { path, absolute, original: readTracked({ path, absolute }) };
    snapshots.set(path, input);
    return input;
  }

  if (website) {
    const stylesheet = snapshot(tracked(join(root, websiteStylesheet)));
    return {
      bindings,
      snapshots,
      available: [websiteBackend(root, stylesheet.absolute)],
    };
  }

  for (const input of programs) {
    const program = tracked(input.program);
    const declarations = tracked(input.declarations);
    if (
      !program.endsWith(".typify") ||
      program === declarations ||
      bindings.has(program)
    ) {
      throw new SetError(
        `${program}: specify a .typify program once with a separate declarations file`,
      );
    }
    const original = snapshot(declarations);
    bindings.set(program, {
      language: input.language,
      declarations: { path: declarations, bytes: original.original },
    });
  }
  if (racketPrinterPath) {
    const printer = snapshot(tracked(racketPrinterPath));
    available = [
      ...backends,
      racketBackend(root, printer.absolute, printer.original),
    ];
  }
  return { bindings, snapshots, available };
}

export async function makePlan(
  cwd: string,
  paths: readonly string[],
  programs: readonly TypifyProgram[] = [],
  racketPrinterPath?: string,
  website = false,
): Promise<Plan> {
  const root = findRoot(cwd);
  const entries = trackedEntries(root).sort((left, right) =>
    left.key < right.key ? -1 : left.key > right.key ? 1 : 0,
  );
  const selected = paths.length === 0 ? undefined : selectedPaths(cwd, paths);
  const ignoreEntry = entries.find((entry) => entry.key === ignoreFileName);
  let ignored = new Set<string>();
  if (ignoreEntry !== undefined) {
    checkIgnoreFile(root, ignoreEntry);
    ignored = ignoredPaths(root, ignoreFileName);
  } else {
    checkNoUntrackedIgnoreFile(root);
  }
  const unmerged = entries.filter(
    (entry) =>
      entry.unmerged && (selected === undefined || selected.has(entry.key)),
  );
  if (unmerged.length > 0) {
    const names = unmerged.map((entry) => escapedOf(entry.key)).join(", ");
    throw new SetError(
      `${names}: unmerged in the index; finish the merge and add the files first`,
    );
  }
  const { bindings, snapshots, available } = configureBackends(
    cwd,
    root,
    entries,
    ignored,
    programs,
    racketPrinterPath,
    website,
  );
  const verified = new Set<string>();
  const files: PlannedFile[] = [];
  const changes: Change[] = [];
  const failures: Failure[] = [];
  for (const entry of entries) {
    if (selected !== undefined && !selected.has(entry.key)) {
      continue;
    }
    const text = textOf(entry.key);
    const shown = text ?? Buffer.from(entry.key, "latin1").toString("utf8");
    if (isLink(entry.mode)) {
      files.push({ path: shown, className: "link" });
      continue;
    }
    if (ignored.has(entry.key)) {
      files.push({ path: shown, className: "ignored" });
      continue;
    }
    if (toolWritten.has(baseName(entry.key))) {
      files.push({ path: shown, className: "tool-written" });
      continue;
    }
    if (text === undefined) {
      throw new SetError(
        `${escapedOf(entry.key)}: the name is not valid UTF-8; name it in ${ignoreFileName}`,
      );
    }
    checkDirectories(root, text, verified);
    const program = bindings.get(text);
    const source: Source = {
      path: text,
      absolute: join(root, text),
      ...(program && { program }),
    };
    const bytes = snapshots.get(text)?.original ?? readTracked(source);
    const content = decodeText(bytes);
    const backend = await claimant(source, content, available);
    if (backend === undefined) {
      files.push({
        path: text,
        className: content === undefined ? "binary" : "unformatted",
      });
      continue;
    }
    files.push({
      path: text,
      className: "formatted",
      backend: backend.name,
    });
    const links = lstatTracked(text, source.absolute).nlink;
    if (links > 1) {
      throw new SetError(
        `${text}: has ${links} hard links on disk, and a write would change every name of the file`,
      );
    }
    let output: Uint8Array;
    try {
      if ("formatBytes" in backend) {
        output = await backend.formatBytes(bytes, source);
      } else {
        // The claimant only admits a text printer when decoding succeeded.
        output = encoder.encode(await backend.format(content!, source));
      }
    } catch (error) {
      failures.push({
        path: text,
        backend: backend.name,
        message: messageOf(error),
      });
      continue;
    }
    if (!sameBytes(output, bytes)) {
      changes.push({
        path: text,
        absolute: source.absolute,
        original: bytes,
        bytes: output,
      });
    }
  }
  return {
    root,
    files,
    changes,
    failures,
    backends: available,
    inputs: [...snapshots.values()],
  };
}
