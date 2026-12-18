// One definition of "the same project folder": the real path as the filesystem spells it (so case variants of a
// folder on a case-insensitive disk agree), in Unicode NFC (so macOS's decomposed names agree). Every per-project
// key in the studio (project memory, background plans, profiles, runtimes) is derived from it.
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

/** Canonical absolute path of a project folder; a folder that no longer exists falls back to its resolved path. */
export function canonicalProject(p) {
  const abs = path.resolve(String(p));
  let real;
  try { real = fs.realpathSync.native(abs); } catch { real = abs; }
  return real.normalize("NFC");
}
export const projectKey = canonicalProject;
export const projectHash = (p) => createHash("sha256").update(canonicalProject(p)).digest("hex");
/** The hash older versions used (plain realpath, no normalisation): only for reading and migrating existing data. */
export function legacyProjectHash(p) {
  let real;
  try { real = fs.realpathSync(path.resolve(String(p))); } catch { return null; }
  const h = createHash("sha256").update(real).digest("hex");
  return h === projectHash(p) ? null : h;
}
export function sameProject(a, b) {
  if (!a || !b) return false;
  return canonicalProject(a) === canonicalProject(b);
}
