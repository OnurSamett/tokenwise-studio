// "Sign in" for a service: opens Terminal on macOS running one FIXED command picked by service id from this
// allow-list. Nothing from the request ever reaches the command, and the app never sees a credential: the
// CLI's own login flow does the work. Elsewhere (or when Terminal cannot open) the command is returned so the
// UI can show it with a Copy button.
import { spawnSync, resolveCommand } from "./process.js";
import { cursorAgentBin } from "./cursor.js";
import { findAgy } from "./antigravity.js";

export const SIGNIN_SERVICES = ["claude", "codex", "gemini", "cursor"];
const FIXED = {
  claude: () => ({ bin: "claude", args: ["auth", "login"] }),
  codex: () => ({ bin: "codex", args: ["login"] }),
  cursor: () => ({ bin: cursorAgentBin(), args: ["login"] }),
  gemini: () => { const agy = findAgy(); return agy ? { bin: agy, args: [] } : null; },
};

/** POSIX single-quote a word so paths with spaces, quotes or non-ASCII letters survive the shell. */
export const shellQuote = (s) => /^[A-Za-z0-9_@%+=:,./-]+$/.test(s) ? s : `'${String(s).replace(/'/g, `'\\''`)}'`;

/** The fixed command for a service: { command, bin, args } or null (unknown id, or nothing to run). */
export function signinCommand(id) {
  if (typeof id !== "string" || !Object.hasOwn(FIXED, id)) return null;
  const f = FIXED[id]();
  if (!f) return null;
  const found = resolveCommand(f.bin);
  const bin = found && found.includes("/") ? found : f.bin;
  return { bin, args: f.args, found: bin !== f.bin || f.bin.includes("/"), command: [bin, ...f.args].map(shellQuote).join(" ") };
}

// The shell text goes to AppleScript as an argument (item 1 of argv), never spliced into the script source.
const SCRIPT = ["on run argv", 'tell application "Terminal"', "activate", "do script (item 1 of argv)", "end tell", "end run"];
export function terminalRunner(command) {
  const args = SCRIPT.flatMap((l) => ["-e", l]).concat(["--", command]);
  const r = spawnSync("osascript", args, { encoding: "utf8", timeout: 8000, stdio: ["ignore", "ignore", "ignore"] });
  return !r.error && r.status === 0;
}

/** Start a sign-in. Returns { id, command, opened } or throws an Error with .status. */
export function startSignin(id, { platform = process.platform, runner } = {}) {
  const c = signinCommand(id);
  if (!c) { const e = new Error(Object.hasOwn(FIXED, id) ? "Nothing to sign in to. Install it first." : "Unknown service"); e.status = Object.hasOwn(FIXED, id) ? 409 : 400; throw e; }
  if (platform !== "darwin") return { id, command: c.command, opened: false };
  if (!runner && process.env.TOKENWISE_TEST === "1") { const e = new Error("Opening Terminal is disabled under tests"); e.status = 403; throw e; }
  let opened = false;
  try { opened = !!(runner || terminalRunner)(c.command); } catch { opened = false; }
  return { id, command: c.command, opened };
}
