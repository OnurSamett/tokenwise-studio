// What a turn must say out loud. Everything else (steps, models, tokens, cost) may fold into "Details";
// whatever this module returns is always on screen.
const DENIED = /requires approval|can't be checked|Parser skipped|permission|not allowed|denied/i;
export const isDenied = (text) => DENIED.test(String(text || ""));

const BAD_TEST = new Set(["fail", "timeout", "error"]);
export const isReviewable = (j) => !!(j.write && j.status === "done" && j.files?.length);

/**
 * turn: { last, running, status, replied, errors: [text], jobs, inCompare(job) }
 * Returns facts in reading order: failed | stopped | denied | job-failed | tests-failed | playtest-failed | review.
 */
export function turnFacts({ last = false, running = false, status = "idle", replied = false, errors = [], jobs = [], inCompare = () => false }) {
  const facts = [], denied = errors.filter(isDenied), real = errors.filter((e) => !isDenied(e));
  // Chat status belongs to the last turn; an older turn that ended without an answer but with an error failed too.
  if (!running) {
    if ((last && status === "failed") || (!replied && real.length)) facts.push({ kind: "failed", text: real.at(-1) || "" });
    else if (last && status === "stopped") facts.push({ kind: "stopped" });
  }
  if (denied.length) facts.push({ kind: "denied", n: denied.length });
  for (const job of jobs) {
    if (job.status === "failed") facts.push({ kind: "job-failed", job });
    else if (BAD_TEST.has(job.test?.status) && job.status === "done") facts.push({ kind: "tests-failed", job });
    else if (job.playtest?.verdict === "fail") facts.push({ kind: "playtest-failed", job });
  }
  // Candidates of an open comparison are picked in the comparison, not applied one by one.
  const review = jobs.filter((j) => isReviewable(j) && !inCompare(j));
  if (review.length) facts.push({ kind: "review", jobs: review, files: [...new Set(review.flatMap((j) => j.files))], tested: review.every((j) => j.test?.status === "pass"), canApply: review.length === 1 && !BAD_TEST.has(review[0].test?.status) });
  return facts;
}

/** Errors the turn recovered from stay in Details, but its one visible line says how many there were. */
export const recoveredErrors = (errors, facts) => facts.some((f) => f.kind === "failed") ? 0 : errors.filter((e) => !isDenied(e)).length;
