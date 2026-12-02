#!/usr/bin/env node
/**
 * Guards the "always searchable" rule (tCrm template 1.2.0): apps/web/src uses
 * `SearchSelect` (components/search-select.tsx) instead of a raw `<select>`.
 * A raw one is only allowed when the opening tag (or one of the 2 lines above
 * it) carries a `native-select-ok` comment explaining why. Comment lines are
 * ignored. Run in CI and the pre-push hook: `npm run verify:native-select`.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const repo = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const root = path.join(repo, "apps/web/src");

function* walk(dir) {
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) yield* walk(full);
    else if (full.endsWith(".tsx") || full.endsWith(".jsx")) yield full;
  }
}

const offenders = [];
for (const file of walk(root)) {
  const lines = readFileSync(file, "utf8").split("\n");
  lines.forEach((line, i) => {
    if (!/<select[\s>]/.test(line)) return;
    const trimmed = line.trim();
    if (trimmed.startsWith("*") || trimmed.startsWith("//") || trimmed.startsWith("/*")) return;
    const near = lines.slice(Math.max(0, i - 2), i + 3).join("\n");
    if (!near.includes("native-select-ok")) offenders.push(`${path.relative(repo, file)}:${i + 1}`);
  });
}

if (offenders.length > 0) {
  console.error(
    "verify-native-select: raw <select> found. Use <SearchSelect> from @/components/search-select, or add a `native-select-ok` comment with the reason:\n  " +
      offenders.join("\n  "),
  );
  process.exit(1);
}
console.log("verify-native-select: ok");
