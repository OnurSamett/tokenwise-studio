// Shared helpers for the security regression tests (not a test file itself).
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));
export async function withHome(fn) {
  const saved = { HOME: process.env.HOME, N: process.env.TOKENWISE_NOTIFY };
  const home = fs.realpathSync(tmp("tw-sec-home-"));
  process.env.HOME = home; process.env.TOKENWISE_NOTIFY = "0";
  try { return await fn(home); }
  finally {
    process.env.HOME = saved.HOME;
    if (saved.N === undefined) delete process.env.TOKENWISE_NOTIFY; else process.env.TOKENWISE_NOTIFY = saved.N;
    fs.rmSync(home, { recursive: true, force: true });
  }
}
export function gitRepo() {
  const repo = fs.realpathSync(tmp("tw-sec-repo-"));
  const git = (...a) => execFileSync("git", ["-C", repo, ...a], { stdio: "ignore" });
  git("init"); git("config", "user.email", "t@t"); git("config", "user.name", "T");
  fs.writeFileSync(path.join(repo, "a.txt"), "hi\n"); git("add", "-A"); git("commit", "-m", "i");
  return repo;
}
