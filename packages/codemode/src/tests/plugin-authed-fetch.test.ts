import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const PLUGINS = join(here, "..", "..", "..", "codemode-plugins");

/**
 * Every request a bundled plugin makes goes through its call's network
 * (SHFT-3118): signed ones through its declared credential, whose transport
 * sends on the call's network, and credential-free ones (signed URLs,
 * public CDNs, public APIs) through `networkFetch(ctx)`. So no plugin file
 * calls the global `fetch`, or hands `globalThis.fetch` on, and a request
 * the host routed through a private network never leaves past it. The
 * `network/raw-fetch` lint rule says the same of any plugin's source.
 */

function pluginSources(): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(PLUGINS)) {
    if (entry === "dist" || entry === "node_modules" || entry === "icons")
      continue;
    const dir = join(PLUGINS, entry);
    if (!statSync(dir).isDirectory()) continue;
    const roots = entry === "_shared" ? [dir] : [join(dir, "src")];
    for (const root of roots) {
      let names: string[];
      try {
        names = readdirSync(root);
      } catch {
        continue;
      }
      for (const name of names) {
        if (!name.endsWith(".ts")) continue;
        const full = join(root, name);
        if (!statSync(full).isFile()) continue;
        out.push(
          entry === "_shared" ? `_shared/${name}` : `${entry}/src/${name}`,
        );
      }
    }
  }
  return out.sort();
}

/** `fetch(` as a call, not `options.fetch` or `networkFetch(`; or the global fetch handed on. */
const RAW_FETCH = /(?<![.\w$])fetch\s*\(|\bglobalThis\.fetch\b/;

function source(rel: string): string {
  return readFileSync(join(PLUGINS, rel), "utf-8");
}

function filesWithRawFetch(): string[] {
  return pluginSources().filter((rel) => RAW_FETCH.test(source(rel)));
}

describe("every plugin request goes through its call's network", () => {
  it("no plugin file calls the global fetch or hands it on", () => {
    assert.deepEqual(
      filesWithRawFetch(),
      [],
      "send it through networkFetch(ctx), or through the plugin's declared credential",
    );
  });
});
