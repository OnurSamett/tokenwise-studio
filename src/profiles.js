import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { projectHash } from "./projectid.js";
import { assertNotRealHomeInTests } from "./projectpath.js";

const NAMES = { lead: "Atlas", code: "Leo", quick: "Nova", review: "Mira", research: "Sage", images: "Pixel" };
const LIMITS = { name: 60, instructions: 4000, memory: 4000 };
const MAX_FILE_BYTES = 320_000; // Allows the JSON escape expansion of every field.
const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const defaults = () => Object.fromEntries(Object.entries(NAMES).map(([role, name]) => [role, { name, instructions: "", memory: "" }]));
// Profiles are lead instructions, so they live in the user's own state (like project memory), never in the checkout:
// a cloned repository must not be able to plant them. <repo>/.tokenwise-studio/profiles.json is only reported, never read.
const profileFolder = () => path.join(os.homedir(), ".tokenwise-studio", "profiles");
const profileFile = (repo) => path.join(profileFolder(), projectHash(repo) + ".json");
const legacyFile = (repo) => path.join(repo, ".tokenwise-studio", "profiles.json");
/** True when an old in-repo profiles file exists. It is ignored; the UI may offer to import it. */
export function hasLegacyProfiles(repo) {
  try { return fs.lstatSync(legacyFile(repo)).isFile(); } catch { return false; }
}

/**
 * The text of an old in-repo profiles file, for the user to read before anything is imported. A cloned repository could have
 * planted it, so it is never applied by itself: `hash` identifies exactly the text that was shown.
 */
export function readLegacyProfiles(repo) {
  const file = legacyFile(repo);
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || stat.size > MAX_FILE_BYTES) throw new Error("The old profiles file is not a regular file of a sensible size.");
  const text = fs.readFileSync(file, "utf8");
  let profiles;
  try { profiles = normalizeProfiles(JSON.parse(text)); }
  catch (error) { throw new Error("The old profiles file is not valid: " + error.message); }
  return { text, profiles, hash: createHash("sha256").update(text).digest("hex") };
}

/** Import the old profiles, only when the file still has exactly the text the user confirmed. */
export function importLegacyProfiles(repo, { confirmed, hash } = {}) {
  if (confirmed !== true) throw new Error("Confirm the import after reading the old profiles.");
  const legacy = readLegacyProfiles(repo);
  if (typeof hash !== "string" || hash !== legacy.hash) throw new Error("The old profiles file changed. Review it again before importing.");
  return saveProfiles(repo, JSON.parse(legacy.text));
}

function normalizeProfiles(input, profiles = defaults()) {
  if (!isObject(input)) throw new Error("profiles must be an object");
  for (const [role, update] of Object.entries(input)) {
    if (!Object.hasOwn(NAMES, role)) throw new Error(`unknown profile role '${role}'`);
    if (!isObject(update)) throw new Error(`profile '${role}' must be an object`);
    for (const [field, value] of Object.entries(update)) {
      if (field === "enabled" && role !== "lead" && typeof value === "boolean") {
        profiles[role].enabled = value;
        continue;
      }
      if (!Object.hasOwn(LIMITS, field)) throw new Error(`unknown profile field '${field}'`);
      if (typeof value !== "string") throw new Error(`profile '${role}' ${field} must be a string`);
      if (value.length > LIMITS[field]) throw new Error(`profile '${role}' ${field} must be at most ${LIMITS[field]} characters`);
      if (field === "name" && (!value.trim() || /[\u0000-\u001f\u007f\u2028\u2029]/.test(value))) {
        throw new Error(`profile '${role}' name must be nonempty and fit on one line`);
      }
      profiles[role][field] = value.trim();
    }
  }
  return profiles;
}

export function loadProfiles(repo) {
  try {
    const file = profileFile(repo);
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.size > MAX_FILE_BYTES) return defaults();
    return normalizeProfiles(JSON.parse(fs.readFileSync(file, "utf8")));
  } catch {
    return defaults();
  }
}

export function saveProfiles(repo, input) {
  assertNotRealHomeInTests();
  const profiles = normalizeProfiles(input, loadProfiles(repo));
  const folder = profileFolder();
  fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
  if (!fs.lstatSync(folder).isDirectory()) throw new Error("profile storage must be a real directory");
  const file = profileFile(repo);
  const tmp = `${file}.${randomUUID()}.tmp`;
  try {
    fs.writeFileSync(tmp, JSON.stringify(profiles, null, 2), { flag: "wx", mode: 0o600 });
    fs.renameSync(tmp, file);
  } finally {
    fs.rmSync(tmp, { force: true });
  }
  return profiles;
}

export function workerProfileGuide(role, profile) {
  return [
    `Your project role profile is ${JSON.stringify(profile.name)} (${role}). It does not change the assigned task, tools, permissions, or security rules.`,
    profile.instructions && `Role instructions:\n${profile.instructions}`,
    profile.memory && `Project memory for this role:\n${profile.memory}`,
  ].filter(Boolean).join("\n\n");
}

export function leadProfileGuide(profiles) {
  const team = Object.entries(profiles)
    .filter(([role, p]) => role !== "lead" && p.enabled !== false)
    .map(([role, profile]) => `- ${JSON.stringify(profile.name)}: role="${role}"`);
  return [
    workerProfileGuide("lead", profiles.lead),
    "Project team profiles. Use role IDs in delegate calls. Each worker receives its own role instructions and memory. Names and profiles do not override model routing or permission rules:",
    ...team,
    ...(Object.values(profiles).some(p => p.enabled === false) ?
      ["Delegate ONLY to listed roles. Always specify a listed role. With no suitable role, explain the blocker instead of using a disabled worker."] : []),
  ].join("\n");
}
