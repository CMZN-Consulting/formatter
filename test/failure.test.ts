import { describe, expect, test } from "bun:test";
import { shellBackend } from "../src/backends/shell.ts";
import { makeRepository, runFormatter, snapshot } from "./scratch.ts";

const files = {
  "README.md": "Title\n=====\n\n* one\n",
  "good.py": "x=1\n",
  "broken.py": "def (:\n    pass\n",
  "run.sh": "if true;then\necho  hi\nfi\n",
  "data.json": '{"a":1}\n',
};

describe("a syntax error in one file stops every write", () => {
  test("write exits 2 and leaves every file as it was", () => {
    const root = makeRepository(files);
    const before = snapshot(root);
    const run = runFormatter(root, ["write"]);
    expect(run.exitCode).toBe(2);
    expect(snapshot(root)).toEqual(before);
  });

  test("the report names the file, its backend and the reason", () => {
    const root = makeRepository(files);
    const run = runFormatter(root, ["write", "--json"]);
    expect(run.exitCode).toBe(2);
    const report = JSON.parse(run.stdout);
    expect(report.failed).toHaveLength(1);
    expect(report.failed[0].path).toBe("broken.py");
    expect(report.failed[0].backend).toBe("ruff");
    expect(report.failed[0].message).not.toBe("");
    expect(report.changed).toEqual([
      "README.md",
      "data.json",
      "good.py",
      "run.sh",
    ]);
  });

  test("a syntax error in a shell script stops the write the same way", () => {
    const root = makeRepository({
      ...files,
      "broken.py": "pass\n",
      "broken.sh": "if then fi (\n",
    });
    const before = snapshot(root);
    const run = runFormatter(root, ["write"]);
    expect(run.exitCode).toBe(2);
    expect(run.stdout).toContain("failed         1\n  broken.sh  shell: ");
    expect(snapshot(root)).toEqual(before);
  });

  test("a syntax error in a Prettier file stops the write the same way", () => {
    const root = makeRepository({
      ...files,
      "broken.py": "pass\n",
      "broken.json": '{"a": }\n',
    });
    const before = snapshot(root);
    const run = runFormatter(root, ["write"]);
    expect(run.exitCode).toBe(2);
    expect(run.stdout).toContain("failed         1\n  broken.json  prettier: ");
    expect(snapshot(root)).toEqual(before);
  });

  test("a carriage return in a shell script stops the write, naming the byte", () => {
    for (const script of ["echo a\r\necho b\r\n", "echo a\recho  b\n"]) {
      const root = makeRepository({
        ...files,
        "broken.py": "pass\n",
        "run.sh": script,
      });
      const before = snapshot(root);
      const run = runFormatter(root, ["write"]);
      expect(run.exitCode).toBe(2);
      expect(run.stdout).toContain(
        "failed         1\n  run.sh  shell: line 1 holds a carriage return byte (0x0D)",
      );
      expect(snapshot(root)).toEqual(before);
    }
  });
});

describe("shell array keys survive formatting", () => {
  const file = { path: "run.bash", absolute: "run.bash" };
  function runBash(text: string): string {
    const result = Bun.spawnSync(["bash", "--noprofile", "--norc", "-c", text]);
    expect(result.exitCode).toBe(0);
    return result.stdout.toString();
  }

  test("refuses changes in assignments, compound elements and parameter expansions", async () => {
    const programs = [
      'declare -A a; a[ badge ]=ok; echo "${a[" badge "]}"',
      'declare -A a=([local-base]=ok); echo "${a["local-base"]}"',
      'readkey() { echo "${a[x-y]}"; }; declare -A a=(["x-y"]=ok); readkey',
      'declare -A a=(["x-y"]=ok); echo "${unused:-${a[x-y]}}"',
      'declare -A a; (( a[x-y] = 4 )); [[ ${a["x-y"]} = 4 ]] && echo ok',
      'declare -A a=([key]=ok); echo "${a[${a[ x-y ]:-key}]}"',
    ];
    for (const program of programs) {
      const text = "# clé\n" + program + "\n";
      expect(runBash(text)).toBe("ok\n");
      await expect(shellBackend.format(text, file)).rejects.toThrow(
        "line 2: formatting would change a shell array subscript",
      );
    }
  });

  test("retains quoted associative keys while formatting the surrounding commands", async () => {
    const text = 'declare -A a=(["x-y"]=ok);printf "%s" "${a["x-y"]}"\n';
    const formatted = await shellBackend.format(text, file);
    expect(formatted).not.toBe(text);
    expect(runBash(text)).toBe("ok");
    expect(runBash(formatted)).toBe("ok");
    expect(await shellBackend.format(formatted, file)).toBe(formatted);
  });

  test("a changed subscript blocks writes to every file", () => {
    const root = makeRepository({
      "doc.json": '{"a":1}\n',
      "run.bash": 'declare -A a=([x-y]=v); echo "${!a[@]}"\n',
    });
    const before = snapshot(root);
    const run = runFormatter(root, ["write"]);
    expect(run.exitCode).toBe(2);
    expect(run.stdout).toContain(
      "formatting would change a shell array subscript",
    );
    expect(snapshot(root)).toEqual(before);
  });
});
