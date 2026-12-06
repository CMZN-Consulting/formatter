import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import type * as Prettier from "prettier";
import type { Backend } from "../backend.ts";
import style from "../../profiles/website.json" with { type: "json" };

export const websiteStylesheet = style.tailwindStylesheet;

const prettierVersion = "3.10.2";
const importSorter = "@trivago/prettier-plugin-sort-imports";
const tailwindSorter = "prettier-plugin-tailwindcss";

export function websiteBackend(root: string, stylesheet: string): Backend {
  const require = createRequire(join(root, "package.json"));
  function sitePackage(name: string, version: string): string {
    const directory = join(root, "node_modules", name);
    let metadata: { name?: string; version?: string };
    try {
      metadata = JSON.parse(
        readFileSync(join(directory, "package.json"), "utf8"),
      );
    } catch {
      throw new Error(
        `website profile requires ${name}@${version} in the site's node_modules`,
      );
    }
    if (metadata.name !== name || metadata.version !== version) {
      throw new Error(
        `website profile requires ${name}@${version}, found ${metadata.name}@${metadata.version}`,
      );
    }
    return require.resolve(directory);
  }

  const prettier = require(
    sitePackage("prettier", prettierVersion),
  ) as typeof Prettier;
  const pluginVersions: Record<string, string> = {
    [importSorter]: "6.0.3",
    [tailwindSorter]: "0.8.1",
  };
  const plugins = style.plugins.map((name) => {
    const version = pluginVersions[name];
    if (!version) throw new Error(`unrecognized website plugin ${name}`);
    return sitePackage(name, version);
  });
  const options = {
    ...(style as Prettier.Options),
    plugins,
    tailwindStylesheet: stylesheet,
  };
  return {
    name: "prettier-website",
    version: prettier.version,
    async claims(source) {
      const info = await prettier.getFileInfo(source.absolute, {
        resolveConfig: false,
        withNodeModules: true,
        plugins,
      });
      return info.inferredParser !== null;
    },
    format(text, source) {
      return prettier.format(text, { ...options, filepath: source.absolute });
    },
  };
}
