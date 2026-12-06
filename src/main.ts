import { SetError } from "./git.ts";
import { emit } from "./output.ts";
import { makePlan, type TypifyProgram } from "./plan.ts";
import { makeReport, renderJson, renderText } from "./report.ts";
import { writeChanges } from "./write.ts";

const usage = `usage: formatter check [--json] [--profile website] [--racket-printer MODULE] [--typify-program DECLARATIONS LANGUAGE PROGRAM]... [PATH ...]
       formatter write [--json] [--profile website] [--racket-printer MODULE] [--typify-program DECLARATIONS LANGUAGE PROGRAM]... [PATH ...]
`;

interface Command {
  readonly mode: "check" | "write";
  readonly json: boolean;
  readonly website: boolean;
  readonly paths: readonly string[];
  readonly programs: readonly TypifyProgram[];
  readonly racketPrinter: string | undefined;
}

function parse(args: readonly string[]): Command | undefined {
  const [mode, ...rest] = args;
  if (mode !== "check" && mode !== "write") {
    return undefined;
  }
  let json = false;
  let website = false;
  let options = true;
  let racketPrinter: string | undefined;
  const paths: string[] = [];
  const programs: TypifyProgram[] = [];
  const tokens = rest[Symbol.iterator]();
  for (const arg of tokens) {
    if (options && arg === "--") {
      options = false;
    } else if (options && arg === "--json") {
      json = true;
    } else if (options && arg === "--profile") {
      if (website || tokens.next().value !== "website") return undefined;
      website = true;
    } else if (options && arg === "--racket-printer") {
      const module = tokens.next().value;
      if (!module || module.startsWith("--") || racketPrinter !== undefined)
        return undefined;
      racketPrinter = module;
    } else if (options && arg === "--typify-program") {
      const declarations = tokens.next().value;
      const language = tokens.next().value;
      const program = tokens.next().value;
      if (!declarations || !language || !program) return undefined;
      programs.push({ declarations, language, program });
    } else if (options && arg.startsWith("-")) {
      return undefined;
    } else {
      paths.push(arg);
    }
  }
  if (website && (racketPrinter || programs.length)) return undefined;
  return { mode, json, website, paths, programs, racketPrinter };
}

async function main(args: readonly string[]): Promise<number> {
  const command = parse(args);
  if (command === undefined) {
    emit(2, usage);
    return 2;
  }
  const plan = await makePlan(
    process.cwd(),
    command.paths,
    command.programs,
    command.racketPrinter,
    command.website,
  );
  const failed = plan.failures.length > 0;
  let label = "would change";
  if (command.mode === "write" && !failed) {
    writeChanges(plan.changes, plan.inputs);
    label = "changed";
  }
  const report = makeReport(plan);
  const reason = emit(
    1,
    command.json ? renderJson(report) : renderText(report, label),
  );
  if (reason !== undefined) {
    emit(2, `formatter: the report could not be written: ${reason}\n`);
  }
  if (failed) {
    return 2;
  }
  return command.mode === "check" && plan.changes.length > 0 ? 1 : 0;
}

export async function run(args: readonly string[]): Promise<number> {
  try {
    return await main(args);
  } catch (error) {
    const message = error instanceof SetError ? error.message : String(error);
    emit(2, `formatter: ${message}\n`);
    return 2;
  }
}

process.exitCode = await run(process.argv.slice(2));
