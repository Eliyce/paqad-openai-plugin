import { createRequire as __paqadCreateRequire } from 'module'; const require = __paqadCreateRequire(import.meta.url);
import {
  validateStageEvidenceRow
} from "./chunk-XLTEZBGY.js";
import {
  execaSync
} from "./chunk-7Q7CAMLS.js";
import {
  FileLockLostError,
  FileLockTimeoutError,
  withOwnedFileLockSync
} from "./chunk-XDQSKQ4S.js";
import {
  changeOwnTickets,
  computeCommitSplit
} from "./chunk-AOQPGSR4.js";
import {
  BACKSTOP_WRITER,
  ORCHESTRATOR_AGENT,
  adoptableInFlightOnBranch,
  augmentWithBundleArtifacts,
  foldRowsWithKey,
  heldInFlightOnBranch,
  isBundleClosed,
  isBundleMaterialized,
  isFeatureFinished,
  isKnownStage,
  listFeatureDirs,
  readChangeConstants,
  readFeatureRecord,
  reconcileSessionControl,
  seedFeatureRecord,
  updateFeatureRecord
} from "./chunk-36YC4F3T.js";
import {
  STAGE_EVIDENCE_DOC_TYPE,
  STAGE_EVIDENCE_SCHEMA_VERSION,
  UNTITLED_FEATURE_TITLE,
  buildDocumentEnvelope,
  mintFeatureDirName,
  stampBundleRow
} from "./chunk-DSHVHBCW.js";
import {
  forkBranchOf,
  readGitState
} from "./chunk-JHNXF3Q2.js";
import {
  resolveFrameworkConfig
} from "./chunk-IPJ5DASU.js";
import {
  readUnitFile
} from "./chunk-YYYZFR4S.js";
import {
  resolveSessionId
} from "./chunk-QIG7IVEX.js";
import {
  markDone,
  readSessionControl,
  resumeFeature,
  setActiveFeature
} from "./chunk-KCKBSNXX.js";
import {
  featureChangeKey,
  featureDir,
  featureFilePath,
  parseFeatureDirName
} from "./chunk-AC2IOJRH.js";
import {
  dirname,
  join
} from "./chunk-MGZHSGCH.js";
import {
  PATHS
} from "./chunk-NACMWU6D.js";
import {
  init_esm_shims
} from "./chunk-PDIDASFF.js";

// src/feature-evidence/stage-ledger.ts
init_esm_shims();
import { readFileSync as readFileSync6 } from "fs";
import { join as join6 } from "path";

// src/stage-evidence/checkpoint.ts
init_esm_shims();
import {
  appendFileSync,
  chmodSync,
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  utimesSync
} from "fs";
import { tmpdir } from "os";
var CHECKPOINT_REF_ROOT = "refs/paqad/checkpoints";
var CHECKPOINT_MAX_UNTRACKED_BYTES = 50 * 1024 * 1024;
var CHECKPOINT_BUDGET_MS = 500;
var CHECKPOINT_DEADLINE_MS = 5e3;
var CHANGE_ULID_RE = /^[0-7][0-9A-HJKMNP-TV-Z]{25}$/;
var COMMIT_RE = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/;
var IN_PROGRESS_MARKERS = [
  "MERGE_HEAD",
  "rebase-merge",
  "rebase-apply",
  "CHERRY_PICK_HEAD",
  "REVERT_HEAD"
];
var IDENTITY_ENV = {
  GIT_AUTHOR_NAME: "paqad",
  GIT_AUTHOR_EMAIL: "paqad@localhost",
  GIT_COMMITTER_NAME: "paqad",
  GIT_COMMITTER_EMAIL: "paqad@localhost"
};
function runGit(cwd, args, options) {
  try {
    const result = execaSync("git", ["-c", "gc.auto=0", ...args], {
      cwd,
      reject: false,
      timeout: Math.max(1, options.timeout),
      windowsHide: true,
      stripFinalNewline: false,
      env: { GIT_OPTIONAL_LOCKS: "0", GIT_TERMINAL_PROMPT: "0", ...options.env },
      ...options.input === void 0 ? { stdin: "ignore" } : { input: options.input }
    });
    return {
      ok: result.exitCode === 0 && result.timedOut !== true,
      stdout: result.stdout,
      stderr: result.stderr,
      timedOut: result.timedOut === true
    };
  } catch (error) {
    return {
      ok: false,
      stdout: "",
      stderr: error instanceof Error ? error.message : String(error),
      timedOut: false
    };
  }
}
function checkpointRefName(change, stage) {
  return `${CHECKPOINT_REF_ROOT}/${change}/${stage}`;
}
function isValidChangeUlid(change) {
  return CHANGE_ULID_RE.test(change);
}
function parseCheckpointRef(ref) {
  const parts = ref.split("/");
  if (parts.length !== 5 || `${parts[0]}/${parts[1]}/${parts[2]}` !== CHECKPOINT_REF_ROOT) {
    return null;
  }
  const change = parts[3];
  const stage = parts[4];
  return isValidChangeUlid(change) && isKnownStage(stage) ? { change, stage } : null;
}
function appendCheckpointLog(projectRoot, line, now = /* @__PURE__ */ new Date()) {
  try {
    if (!existsSync(join(projectRoot, PATHS.AGENCY_DIR))) return;
    const path2 = join(projectRoot, PATHS.CHECKPOINT_LOG);
    mkdirSync(dirname(path2), { recursive: true });
    appendFileSync(path2, `${now.toISOString()} ${line}
`);
  } catch {
  }
}
function nulList(text) {
  return text.split("\0").filter((part) => part !== "");
}
function oversizedUntracked(toplevel, listed) {
  const skipped = [];
  for (const path2 of nulList(listed)) {
    try {
      const stat = lstatSync(join(toplevel, path2));
      if (stat.isFile() && stat.size > CHECKPOINT_MAX_UNTRACKED_BYTES) skipped.push(path2);
    } catch {
    }
  }
  return skipped.sort();
}
function addPathspecs(skipped) {
  return [".", ...skipped.map((path2) => `:(top,exclude,literal)${path2}`)].map((spec) => `${spec}\0`).join("");
}
function isDetached(gitDir) {
  return !readFileSync(join(gitDir, "HEAD"), "utf8").startsWith("ref:");
}
function blockingState(gitDir) {
  for (const marker of IN_PROGRESS_MARKERS) {
    if (existsSync(join(gitDir, marker))) {
      return { reason: "operation-in-progress", detail: `${marker} is present` };
    }
  }
  if (existsSync(join(gitDir, "index.lock"))) {
    return { reason: "index-locked", detail: "index.lock is held by another git process" };
  }
  return null;
}
function firstLine(text) {
  return text.trim().split("\n")[0];
}
function planCheckpoint(projectRoot, remaining) {
  const probe = runGit(
    projectRoot,
    ["rev-parse", "--is-inside-work-tree", "--show-toplevel", "--absolute-git-dir"],
    { timeout: remaining() }
  );
  const [inside, toplevel, gitDir] = probe.stdout.trim().split("\n");
  if (!probe.ok || inside !== "true" || !toplevel || !gitDir) {
    return { reason: "not-a-git-repo", detail: "the project is not inside a git work tree" };
  }
  const head = runGit(toplevel, ["log", "-1", "--format=%H %ct", "HEAD", "--"], {
    timeout: remaining()
  });
  const [sha, seconds] = head.stdout.trim().split(" ");
  if (!head.ok || !sha || !COMMIT_RE.test(sha) || !/^\d+$/.test(String(seconds))) {
    return { reason: "no-commits", detail: "the repository has no commit yet" };
  }
  const blocked = blockingState(gitDir);
  if (blocked) return blocked;
  return { toplevel, gitDir, head: sha, headTime: seconds, detached: isDetached(gitDir) };
}
function workTree(plan, remaining, then) {
  const scratch = mkdtempSync(join(tmpdir(), "paqad-checkpoint-"));
  try {
    chmodSync(scratch, 448);
    const index = join(scratch, "index");
    const realIndex = join(plan.gitDir, "index");
    if (existsSync(realIndex)) {
      const stamp = statSync(realIndex);
      copyFileSync(realIndex, index);
      chmodSync(index, 384);
      utimesSync(index, stamp.atime, stamp.mtime);
    }
    const step = (args, input, env = { GIT_INDEX_FILE: index }) => {
      const left = remaining();
      if (left <= 0) return null;
      return runGit(plan.toplevel, args, { timeout: left, env, input });
    };
    const listed = step(["ls-files", "-z", "--others", "--exclude-standard"]);
    if (!listed?.ok) return gitFailure(listed, "git ls-files");
    const skipped = oversizedUntracked(plan.toplevel, listed.stdout);
    const added = skipped.length === 0 ? step(["add", "-A"]) : step(
      ["add", "-A", "--pathspec-from-file=-", "--pathspec-file-nul"],
      addPathspecs(skipped)
    );
    if (!added?.ok) return gitFailure(added, "git add");
    const tree = step(["write-tree"]);
    if (!tree?.ok) return gitFailure(tree, "git write-tree");
    return then(tree.stdout.trim(), skipped, (args, env) => step(args, void 0, env));
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}
function gitFailure(call, what) {
  return call === null || call.timedOut ? { reason: "overran", detail: `${what} passed the ${CHECKPOINT_DEADLINE_MS} ms limit` } : { reason: "git-failed", detail: `${what}: ${firstLine(call.stderr) || "failed"}` };
}
function treeCommit(plan, request, remaining) {
  return workTree(plan, remaining, (tree, skipped, step) => {
    const message = `paqad checkpoint ${request.change} ${request.stage}`;
    const date = `@${plan.headTime} +0000`;
    const made = step(["commit-tree", tree, "-p", plan.head, "-m", message], {
      ...IDENTITY_ENV,
      GIT_AUTHOR_DATE: date,
      GIT_COMMITTER_DATE: date
    });
    if (!made?.ok || !COMMIT_RE.test(made.stdout.trim()))
      return gitFailure(made, "git commit-tree");
    return { commit: made.stdout.trim(), skipped };
  });
}
function diffSinceCheckpoint(projectRoot, commit, deadlineMs = CHECKPOINT_DEADLINE_MS) {
  if (!COMMIT_RE.test(commit)) return null;
  const deadline = Date.now() + deadlineMs;
  const remaining = () => deadline - Date.now();
  try {
    const probe = runGit(projectRoot, ["rev-parse", "--show-toplevel", "--absolute-git-dir"], {
      timeout: remaining()
    });
    const [toplevel, gitDir] = probe.stdout.trim().split("\n");
    if (!probe.ok || !toplevel || !gitDir) return null;
    const result = workTree({ toplevel, gitDir }, remaining, (tree) => {
      const diffed = runGit(
        toplevel,
        ["diff-tree", "-r", "-z", "--no-renames", "--name-status", commit, tree],
        { timeout: Math.max(1, remaining()) }
      );
      if (!diffed.ok) return gitFailure(diffed, "git diff-tree");
      const parts = nulList(diffed.stdout);
      const entries = [];
      for (let at = 0; at + 1 < parts.length; at += 2) {
        entries.push({ status: parts[at], path: parts[at + 1] });
      }
      return entries;
    });
    return Array.isArray(result) ? result : null;
  } catch {
    return null;
  }
}
function writeCheckpoint(projectRoot, request) {
  const clock = request.clock ?? Date.now;
  const started = clock();
  const deadline = started + (request.deadlineMs ?? CHECKPOINT_DEADLINE_MS);
  const remaining = () => deadline - clock();
  const skip = (reason, detail) => {
    const elapsed = clock() - started;
    appendCheckpointLog(
      projectRoot,
      `checkpoint ${request.change}/${request.stage}: skipped (${reason}) ${detail}; the stage end goes on`
    );
    return { written: false, reason, detail, elapsed_ms: elapsed };
  };
  if (!isValidChangeUlid(request.change) || !isKnownStage(request.stage)) {
    return skip("invalid-ref", "the change id or stage cannot name a checkpoint ref");
  }
  try {
    const plan = planCheckpoint(projectRoot, remaining);
    if ("reason" in plan) return skip(plan.reason, plan.detail);
    const made = treeCommit(plan, request, remaining);
    if ("reason" in made) return skip(made.reason, made.detail);
    const ref = checkpointRefName(request.change, request.stage);
    if (remaining() <= 0) {
      return skip("overran", `the checkpoint passed the ${CHECKPOINT_DEADLINE_MS} ms limit`);
    }
    const updated = runGit(plan.toplevel, ["update-ref", ref, made.commit], {
      timeout: remaining()
    });
    if (!updated.ok) {
      return skip(
        updated.timedOut ? "overran" : "git-failed",
        `git update-ref: ${firstLine(updated.stderr) || "failed"}`
      );
    }
    const elapsed = clock() - started;
    const notes = [];
    if (plan.detached) notes.push("HEAD is detached");
    if (made.skipped.length > 0) {
      notes.push(
        `left out ${made.skipped.length} untracked file(s) over 50 MB: ${made.skipped.join(", ")}`
      );
    }
    if (elapsed > CHECKPOINT_BUDGET_MS) {
      notes.push(`took ${elapsed} ms, over the ${CHECKPOINT_BUDGET_MS} ms budget`);
    }
    if (notes.length > 0) {
      appendCheckpointLog(
        projectRoot,
        `checkpoint ${request.change}/${request.stage}: written ${made.commit}; ${notes.join("; ")}`
      );
    }
    return {
      written: true,
      ref,
      commit: made.commit,
      skipped: made.skipped,
      detached: plan.detached,
      elapsed_ms: elapsed
    };
  } catch (error) {
    return skip("git-failed", String(error));
  }
}
function gitToplevel(projectRoot) {
  const probe = runGit(projectRoot, ["rev-parse", "--show-toplevel"], {
    timeout: CHECKPOINT_DEADLINE_MS
  });
  const toplevel = probe.stdout.trim();
  return probe.ok && toplevel !== "" ? toplevel : null;
}
function listCheckpointRefs(projectRoot, change) {
  if (change !== void 0 && !isValidChangeUlid(change)) return [];
  const toplevel = gitToplevel(projectRoot);
  if (toplevel === null) return [];
  const prefix2 = change === void 0 ? CHECKPOINT_REF_ROOT : `${CHECKPOINT_REF_ROOT}/${change}`;
  const listed = runGit(
    toplevel,
    ["for-each-ref", "--format=%(refname)%00%(objectname)%00%(committerdate:unix)", `${prefix2}/`],
    { timeout: CHECKPOINT_DEADLINE_MS }
  );
  if (!listed.ok) return [];
  const refs = [];
  for (const line of listed.stdout.split("\n")) {
    const [ref, commit, seconds] = line.split("\0");
    if (!ref || !commit) continue;
    const parsed = parseCheckpointRef(ref);
    const committedAt = seconds ? Number(seconds) * 1e3 : null;
    if (parsed) refs.push({ ref, ...parsed, commit, committedAt });
  }
  return refs;
}
function listCheckpoints(projectRoot, change) {
  return listCheckpointRefs(projectRoot, change).map(({ ref, change: key, stage, commit }) => ({
    ref,
    change: key,
    stage,
    commit
  }));
}
function readCheckpoint(projectRoot, change, stage) {
  if (!isValidChangeUlid(change) || !isKnownStage(stage)) return null;
  const toplevel = gitToplevel(projectRoot);
  if (toplevel === null) return null;
  const read = runGit(
    toplevel,
    ["rev-parse", "--verify", "-q", `${checkpointRefName(change, stage)}^{commit}`],
    { timeout: CHECKPOINT_DEADLINE_MS }
  );
  const commit = read.stdout.trim();
  return read.ok && COMMIT_RE.test(commit) ? commit : null;
}
function removeCheckpointRef(projectRoot, ref) {
  if (parseCheckpointRef(ref) === null) return false;
  const toplevel = gitToplevel(projectRoot);
  if (toplevel === null) return false;
  return runGit(toplevel, ["update-ref", "-d", ref], { timeout: CHECKPOINT_DEADLINE_MS }).ok;
}
function removeChangeCheckpoints(projectRoot, change) {
  return listCheckpoints(projectRoot, change).filter((entry) => removeCheckpointRef(projectRoot, entry.ref)).map((entry) => entry.ref);
}
var GIT_CHECKPOINT_REFS = {
  list: (projectRoot) => listCheckpointRefs(projectRoot).map(({ ref, change, committedAt }) => ({
    ref,
    change,
    ...committedAt === null ? {} : { committed_at: committedAt }
  })),
  remove: (projectRoot, ref) => removeCheckpointRef(projectRoot, ref)
};

// src/feature-evidence/delivery.ts
init_esm_shims();
import { execFileSync as execFileSync2 } from "child_process";
import { mkdirSync as mkdirSync3, readFileSync as readFileSync4, renameSync as renameSync2, writeFileSync as writeFileSync2 } from "fs";
import { dirname as dirname2, join as join3 } from "path";

// src/pipeline/git-paths.ts
init_esm_shims();
import { execFileSync } from "child_process";
import { createHash } from "crypto";
import { copyFileSync as copyFileSync2, existsSync as existsSync2, mkdtempSync as mkdtempSync2, readFileSync as readFileSync2, rmSync as rmSync2 } from "fs";
import { tmpdir as tmpdir2 } from "os";
import { join as join2, resolve } from "path";
var DELETED_AT_START = "deleted";
var PINNED_DIFF_ARGS = [
  "-c",
  "core.quotepath=off",
  "diff",
  "--no-color",
  "--no-ext-diff",
  "--no-textconv",
  "--src-prefix=a/",
  "--dst-prefix=b/",
  "--submodule=short",
  "--find-renames"
];
function gitPathList(projectRoot, args) {
  try {
    return execFileSync("git", args, {
      cwd: projectRoot,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 5e3,
      maxBuffer: 16 * 1024 * 1024
    }).split("\0").filter((entry) => entry.length > 0);
  } catch {
    return null;
  }
}
function digestWorkingFile(projectRoot, relativePath) {
  try {
    return createHash("sha256").update(readFileSync2(join2(projectRoot, relativePath))).digest("hex");
  } catch {
    return null;
  }
}
function changedFilesSince(projectRoot, start) {
  const diff = gitPathList(projectRoot, ["diff", "--name-only", "--relative", "-z", start.commit]);
  const untracked = gitPathList(projectRoot, ["ls-files", "--others", "--exclude-standard", "-z"]);
  if (diff === null || untracked === null) return null;
  const merged = start.mergedBase ? gitPathList(projectRoot, ["diff", "--name-only", "--relative", "-z", start.mergedBase]) : null;
  if (start.mergedBase && merged === null) return null;
  const differsFromBase = merged ? new Set(merged) : null;
  const worktree = start.worktree ?? {};
  return [
    .../* @__PURE__ */ new Set([
      ...diff.filter((path2) => !differsFromBase || differsFromBase.has(path2)),
      ...untracked
    ])
  ].map((path2) => path2.replace(/\\/g, "/")).filter((path2) => !isPaqadArtifactPath(path2)).filter((path2) => {
    const atStart = worktree[path2];
    return atStart === void 0 || (digestWorkingFile(projectRoot, path2) ?? DELETED_AT_START) !== atStart;
  }).sort();
}
function parseAddedLines(diff) {
  const added = {};
  let path2 = null;
  let inHunk = false;
  for (const line of diff.split("\n")) {
    if (line.startsWith("diff --git ")) {
      path2 = null;
      inHunk = false;
    } else if (!inHunk && line.startsWith("+++ ")) {
      const name = line.slice(4).replace(/\t$/u, "");
      path2 = name.startsWith("b/") ? name.slice(2) : null;
    } else if (line.startsWith("@@")) {
      inHunk = true;
    } else if (inHunk && path2 !== null && line.startsWith("+")) {
      (added[path2] ??= []).push(line.slice(1));
    }
  }
  return Object.fromEntries(Object.entries(added).map(([file, lines]) => [file, lines.join("\n")]));
}
function readGit(projectRoot, args, env) {
  return execFileSync("git", args, {
    cwd: projectRoot,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
    timeout: 3e4,
    maxBuffer: 256 * 1024 * 1024,
    ...env ? { env } : {}
  });
}
function diffSeeingUntracked(projectRoot, diffArgs, untracked) {
  const scratch = mkdtempSync2(join2(tmpdir2(), "paqad-index-"));
  try {
    const index = resolve(
      projectRoot,
      readGit(projectRoot, ["rev-parse", "--git-path", "index"]).trim()
    );
    const tempIndex = join2(scratch, "index");
    if (existsSync2(index)) copyFileSync2(index, tempIndex);
    const env = { ...process.env, GIT_INDEX_FILE: tempIndex };
    execFileSync(
      "git",
      ["--literal-pathspecs", "add", "-N", "--pathspec-from-file=-", "--pathspec-file-nul"],
      {
        cwd: projectRoot,
        input: untracked.join("\0"),
        stdio: ["pipe", "ignore", "ignore"],
        timeout: 3e4,
        env
      }
    );
    return readGit(projectRoot, diffArgs, env);
  } catch {
    return null;
  } finally {
    rmSync2(scratch, { recursive: true, force: true });
  }
}
function addedLinesSince(projectRoot, start) {
  const changed = changedFilesSince(projectRoot, start);
  const untracked = gitPathList(projectRoot, ["ls-files", "--others", "--exclude-standard", "-z"]);
  if (changed === null || untracked === null) return null;
  const inChange = new Set(changed);
  const newFiles = untracked.filter(
    (path2) => !path2.endsWith("/") && inChange.has(path2.replace(/\\/g, "/"))
  );
  const diffArgs = [...PINNED_DIFF_ARGS, "-U0", "--relative", start.commit];
  const seen = newFiles.length === 0 ? null : diffSeeingUntracked(projectRoot, diffArgs, newFiles);
  let diff;
  try {
    diff = seen ?? readGit(projectRoot, diffArgs);
  } catch {
    return null;
  }
  const added = Object.fromEntries(
    Object.entries(parseAddedLines(diff)).filter(([path2]) => inChange.has(path2))
  );
  if (seen !== null) return added;
  for (const path2 of newFiles) {
    const normalized = path2.replace(/\\/g, "/");
    try {
      added[normalized] = readFileSync2(join2(projectRoot, normalized), "utf8");
    } catch {
    }
  }
  return added;
}
function isPaqadArtifactPath(filePath) {
  const normalized = filePath.replace(/\\/g, "/");
  return normalized === ".paqad" || normalized.startsWith(".paqad/") || normalized.includes("/.paqad/");
}

// src/feature-evidence/bundle-document.ts
init_esm_shims();
import { mkdirSync as mkdirSync2, readFileSync as readFileSync3, renameSync, writeFileSync } from "fs";
var UNKNOWN_DOCUMENT_SESSION = "unknown";
function documentSessionId(projectRoot, dirName, sessionId) {
  const given = sessionId?.trim();
  if (given) return given;
  return readFeatureRecord(projectRoot, dirName)?.session_id ?? UNKNOWN_DOCUMENT_SESSION;
}
function stampFeatureDocument(input) {
  return buildDocumentEnvelope({
    docType: input.docType,
    change: featureChangeKey(input.dirName),
    sessionId: documentSessionId(input.projectRoot, input.dirName, input.sessionId),
    schemaVersion: input.schemaVersion,
    now: input.now,
    body: input.body
  });
}
function readFeatureIndexEntries(projectRoot, dirName, file, key) {
  try {
    const parsed = JSON.parse(
      readFileSync3(join(projectRoot, featureFilePath(dirName, file)), "utf8")
    );
    return Array.isArray(parsed[key]) ? parsed[key] : null;
  } catch {
    return null;
  }
}
function writeFeatureIndexDocument(input) {
  const rel = featureFilePath(input.dirName, input.file);
  const current = readFeatureIndexEntries(
    input.projectRoot,
    input.dirName,
    input.file,
    input.key
  );
  if (current === null && input.entries.length === 0) {
    return { path: null, written: false };
  }
  if (current !== null && JSON.stringify(current) === JSON.stringify(input.entries)) {
    return { path: rel, written: false };
  }
  const doc = stampFeatureDocument({
    projectRoot: input.projectRoot,
    dirName: input.dirName,
    docType: input.docType,
    schemaVersion: input.schemaVersion,
    sessionId: input.sessionId,
    body: { [input.key]: input.entries },
    now: input.now
  });
  const abs = join(input.projectRoot, rel);
  mkdirSync2(dirname(abs), { recursive: true });
  const tmp = `${abs}.tmp-${process.pid}`;
  writeFileSync(tmp, `${JSON.stringify(doc, null, 2)}
`, "utf8");
  renameSync(tmp, abs);
  return { path: rel, written: true };
}

// src/feature-evidence/delivery.ts
var DELIVERY_DOC_TYPE = "paqad.delivery";
var DELIVERY_SCHEMA_VERSION = 2;
var TICKET_ACTION_IDS = [
  "on_pr_open",
  "on_ci_green",
  "on_hld_post"
];
function emptyCommitDecision() {
  return { asked: false, answer: null, recorded_at: null };
}
function emptyDelivery() {
  return {
    schema_version: DELIVERY_SCHEMA_VERSION,
    doc_type: DELIVERY_DOC_TYPE,
    commits: [],
    head_sha: null,
    merge_commit: null,
    commit_decision: emptyCommitDecision(),
    last_link_attempt: null
  };
}
function isDelivery(value) {
  if (typeof value !== "object" || value === null) return false;
  const r = value;
  return r.doc_type === DELIVERY_DOC_TYPE && Array.isArray(r.commits);
}
function atomicWriteJson(absPath, value) {
  mkdirSync3(dirname2(absPath), { recursive: true });
  const tmp = `${absPath}.tmp`;
  writeFileSync2(tmp, `${JSON.stringify(value, null, 2)}
`, "utf8");
  renameSync2(tmp, absPath);
}
function readFeatureDelivery(projectRoot, dirName) {
  try {
    const parsed = JSON.parse(
      readFileSync4(join3(projectRoot, featureFilePath(dirName, "delivery")), "utf8")
    );
    if (isDelivery(parsed)) return parsed;
  } catch {
  }
  return emptyDelivery();
}
function writeFeatureDelivery(projectRoot, dirName, record, recordedAt, sessionId) {
  if (record.branch || record.base_branch) {
    const current = readFeatureRecord(projectRoot, dirName);
    recordBranch(
      projectRoot,
      dirName,
      current?.branch ? null : record.branch,
      current?.base_branch ? null : record.base_branch
    );
  }
  const stamped = stampFeatureDocument({
    projectRoot,
    dirName,
    docType: DELIVERY_DOC_TYPE,
    schemaVersion: DELIVERY_SCHEMA_VERSION,
    sessionId,
    now: recordedAt === void 0 ? void 0 : () => new Date(recordedAt),
    body: {
      commits: record.commits,
      head_sha: record.head_sha,
      merge_commit: record.merge_commit,
      commit_decision: record.commit_decision ?? emptyCommitDecision(),
      last_link_attempt: record.last_link_attempt ?? null,
      start_commit: record.start_commit ?? null,
      ...record.start_worktree ? { start_worktree: record.start_worktree } : {},
      ...record.start_worktree_truncated ? { start_worktree_truncated: true } : {},
      commit_split: record.commit_split ?? null,
      push: record.push ?? null,
      pr: record.pr ?? null,
      ...record.extra_prs && record.extra_prs.length > 0 ? { extra_prs: record.extra_prs } : {},
      ci: record.ci ?? null,
      ...record.ci_read ? { ci_read: record.ci_read } : {},
      ...record.ticket_actions && record.ticket_actions.length > 0 ? { ticket_actions: record.ticket_actions } : {}
    }
  });
  atomicWriteJson(join3(projectRoot, featureFilePath(dirName, "delivery")), stamped);
  return stamped;
}
function featureDeliveryBranch(projectRoot, dirName) {
  return readChangeConstants(projectRoot, dirName).branch ?? readFeatureDelivery(projectRoot, dirName).branch ?? null;
}
function recordBranch(projectRoot, dirName, branch, baseBranch) {
  const patch = {};
  if (branch) patch.branch = branch;
  if (baseBranch) patch.base_branch = baseBranch;
  if (Object.keys(patch).length > 0) {
    updateFeatureRecord(projectRoot, dirName, patch);
  }
}
function refreshCommitSplit(projectRoot, dirName, record) {
  try {
    const feature = readFeatureRecord(projectRoot, dirName);
    const fork = forkBranchOf(projectRoot, readGitState(projectRoot).branch);
    record.commit_split = computeCommitSplit(projectRoot, {
      baseBranch: fork ?? feature?.base_branch ?? void 0,
      startCommit: record.start_commit ?? null,
      ownTickets: changeOwnTickets(feature?.issue, feature?.branch ?? null)
    });
  } catch {
  }
  return record;
}
function seedFeatureDelivery(projectRoot, dirName, input) {
  const record = readFeatureDelivery(projectRoot, dirName);
  record.commit_decision = record.commit_decision ?? emptyCommitDecision();
  if (!record.start_commit && input.startCommit) {
    record.start_commit = input.startCommit;
    const worktree = captureStartWorktree(projectRoot);
    if (worktree) {
      record.start_worktree = worktree.files;
      if (worktree.truncated) record.start_worktree_truncated = true;
    }
  }
  refreshCommitSplit(projectRoot, dirName, record);
  return writeFeatureDelivery(projectRoot, dirName, record, input.recordedAt, input.sessionId);
}
var START_WORKTREE_CAP = 2e3;
function captureStartWorktree(projectRoot) {
  const changed = gitPathList(projectRoot, ["diff", "--name-only", "--relative", "-z", "HEAD"]);
  const untracked = gitPathList(projectRoot, ["ls-files", "--others", "--exclude-standard", "-z"]);
  if (changed === null || untracked === null) return null;
  const paths = [.../* @__PURE__ */ new Set([...changed, ...untracked])].filter((path2) => !isPaqadArtifactPath(path2)).sort();
  const files = {};
  for (const path2 of paths.slice(0, START_WORKTREE_CAP)) {
    files[path2] = digestWorkingFile(projectRoot, path2) ?? DELETED_AT_START;
  }
  return { files, truncated: paths.length > START_WORKTREE_CAP };
}
function readChangeStartPoint(projectRoot, dirName, fallbackBase) {
  const delivery = readFeatureDelivery(projectRoot, dirName);
  const worktree = delivery.start_worktree ?? null;
  const start = delivery.start_commit ?? null;
  const state = readGitState(projectRoot, fallbackBase ? { baseBranch: fallbackBase } : {});
  const fork = forkBranchOf(projectRoot, state.branch);
  if (start && git(projectRoot, ["merge-base", "--is-ancestor", start, "HEAD"]) !== void 0) {
    const merged = latestMergedBase(projectRoot, start, state.head_commit, [
      fork,
      state.base_branch
    ]);
    return {
      commit: merged.after ?? start,
      source: "start_commit",
      base: null,
      worktree,
      mergedBase: merged.after ? null : merged.beside
    };
  }
  const forkPoint = fork ? git(projectRoot, ["merge-base", "HEAD", fork]) : void 0;
  if (fork && forkPoint) {
    return { commit: forkPoint, source: "fork-point", base: fork, worktree };
  }
  if (state.base_commit) {
    return {
      commit: state.base_commit,
      source: "fallback-base",
      base: state.base_branch ?? null,
      worktree
    };
  }
  return null;
}
function latestMergedBase(projectRoot, start, head, bases) {
  const descends = (older, newer) => git(projectRoot, ["merge-base", "--is-ancestor", older, newer]) !== void 0;
  const latest = { after: null, beside: null };
  for (const base of new Set(bases.filter((name) => Boolean(name)))) {
    const point = git(projectRoot, ["merge-base", "HEAD", base]);
    if (!point || point === start || point === head || descends(point, start)) continue;
    const slot = descends(start, point) ? "after" : "beside";
    const current = latest[slot];
    if (current === null || descends(current, point)) latest[slot] = point;
  }
  return latest;
}
function setCommitDecision(projectRoot, dirName, answer, recordedAt) {
  const record = readFeatureDelivery(projectRoot, dirName);
  record.commit_decision = { asked: answer !== "user-requested", answer, recorded_at: recordedAt };
  return writeFeatureDelivery(projectRoot, dirName, record, recordedAt);
}
function recordLinkAttempt(projectRoot, dirName, reason, capturedAt) {
  const record = readFeatureDelivery(projectRoot, dirName);
  record.last_link_attempt = `${capturedAt}: ${reason}`;
  return writeFeatureDelivery(projectRoot, dirName, record, capturedAt);
}
function git(projectRoot, args) {
  try {
    return execFileSync2("git", args, {
      cwd: projectRoot,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"]
    }).trim();
  } catch {
    return void 0;
  }
}
var FIELD_SEPARATOR = String.fromCharCode(31);
function commitsSinceBase(projectRoot, baseRef, headRef = "HEAD") {
  const range2 = baseRef ? `${baseRef}..${headRef}` : headRef;
  const out = git(projectRoot, ["log", range2, "--format=%H%x1f%s"]);
  if (!out) return [];
  return out.split("\n").filter(Boolean).map((line) => {
    const [sha, ...rest] = line.split(FIELD_SEPARATOR);
    return { sha, subject: rest.join(FIELD_SEPARATOR) };
  });
}
function reconcileDeliveryFromGit(projectRoot, dirName, capturedAt, options = {}) {
  const state = readGitState(projectRoot, { baseBranch: options.baseBranch });
  const record = readFeatureDelivery(projectRoot, dirName);
  const seen = new Set(record.commits.map((c) => c.sha));
  for (const commit of commitsSinceBase(projectRoot, state.base_branch)) {
    if (!seen.has(commit.sha)) {
      record.commits.push(commit);
      seen.add(commit.sha);
    }
  }
  recordBranch(projectRoot, dirName, state.branch, state.base_branch);
  record.head_sha = state.head_commit ?? record.head_sha;
  refreshCommitSplit(projectRoot, dirName, record);
  return writeFeatureDelivery(projectRoot, dirName, record, capturedAt);
}
function stampMergeCommit(projectRoot, dirName, mergeSha, capturedAt) {
  const record = readFeatureDelivery(projectRoot, dirName);
  record.merge_commit = mergeSha;
  return writeFeatureDelivery(projectRoot, dirName, record, capturedAt);
}
function resolveDeliveryFeatureByBranch(projectRoot, branch, activeDirName) {
  const matches = listFeatureDirs(projectRoot).filter(
    (dirName) => featureDeliveryBranch(projectRoot, dirName) === branch
  );
  if (matches.length === 0) return null;
  if (activeDirName && matches.includes(activeDirName)) return activeDirName;
  const newest = (dirs) => [...dirs].sort((x, y) => featureChangeKey(x).localeCompare(featureChangeKey(y))).at(-1) ?? null;
  const notDone = matches.filter(
    (dirName) => !isFeatureFinished(readFeatureRecord(projectRoot, dirName)?.status)
  );
  return newest(notDone.length > 0 ? notDone : matches);
}
function recordCommitForBranch(projectRoot, active, commit, capturedAt) {
  const branch = git(projectRoot, ["branch", "--show-current"]);
  const dirName = (branch ? resolveDeliveryFeatureByBranch(projectRoot, branch, active) : null) ?? active;
  if (!dirName) return null;
  const record = readFeatureDelivery(projectRoot, dirName);
  if (featureDeliveryBranch(projectRoot, dirName) === null) {
    recordBranch(projectRoot, dirName, branch);
  }
  if (!record.commits.some((c) => c.sha === commit.sha)) {
    record.commits.push(commit);
  }
  record.head_sha = commit.sha;
  refreshCommitSplit(projectRoot, dirName, record);
  writeFeatureDelivery(projectRoot, dirName, record, capturedAt);
  return dirName;
}
var CI_RANK = { pass: 2, fail: 2, pending: 1, unknown: 0 };
function definedFields(patch) {
  return Object.fromEntries(
    Object.entries(patch).filter(([, value]) => value !== void 0)
  );
}
function mergeCi(previous, next) {
  if (!previous || previous.sha !== next.sha) return next;
  if (CI_RANK[next.state] < CI_RANK[previous.state]) return previous;
  return { ...previous, ...definedFields(next) };
}
function readingIsOlder(record, readAt) {
  if (readAt === void 0) return false;
  const started = Date.parse(readAt);
  return [record.pr?.at, record.ci?.at].some(
    (stored) => stored !== void 0 && Date.parse(stored) > started
  );
}
function recordShip(projectRoot, dirName, patch, at) {
  const record = readFeatureDelivery(projectRoot, dirName);
  const stale = readingIsOlder(record, patch.read_at);
  if (patch.push)
    record.push = { ...record.push, ...definedFields(patch.push), at };
  if (patch.ci_read) record.ci_read = { ...patch.ci_read, at };
  if (patch.pr && !stale) {
    record.pr = {
      number: null,
      url: null,
      draft: null,
      ...record.pr,
      ...definedFields(patch.pr),
      first_at: record.pr?.first_at ?? record.pr?.at ?? at,
      at
    };
  }
  if (patch.extra_prs) {
    record.extra_prs = patch.extra_prs.map((pr) => ({
      number: null,
      url: null,
      draft: null,
      ...definedFields(pr),
      at
    }));
  }
  if (patch.ci && !stale) record.ci = mergeCi(record.ci, { ...patch.ci, at });
  return writeFeatureDelivery(projectRoot, dirName, record, at);
}
function queueTicketAction(projectRoot, dirName, action, at) {
  const record = readFeatureDelivery(projectRoot, dirName);
  const others = (record.ticket_actions ?? []).filter((entry) => entry.id !== action.id);
  record.ticket_actions = [...others, action];
  return writeFeatureDelivery(projectRoot, dirName, record, at);
}
function settleTicketAction(projectRoot, dirName, id, state, reason, at) {
  const record = readFeatureDelivery(projectRoot, dirName);
  const actions = record.ticket_actions ?? [];
  const found = actions.find((entry) => entry.id === id);
  if (!found) {
    const known = actions.map((entry) => entry.id).join(", ") || "none";
    return {
      ok: false,
      message: `No ticket move ${id} is queued for this change (queued: ${known}).`
    };
  }
  const settled = { ...found, state, reason, at };
  record.ticket_actions = actions.map((entry) => entry.id === id ? settled : entry);
  writeFeatureDelivery(projectRoot, dirName, record, at);
  return { ok: true, action: settled };
}
function pendingTicketActions(record) {
  return (record.ticket_actions ?? []).filter((entry) => entry.state === "pending");
}

// src/feature-evidence/ledger-append.ts
init_esm_shims();
import { createHash as createHash2 } from "crypto";
import {
  closeSync,
  existsSync as existsSync3,
  fstatSync,
  fsyncSync,
  mkdirSync as mkdirSync4,
  openSync,
  readSync,
  readdirSync,
  rmdirSync,
  writeSync
} from "fs";
import { dirname as dirname3, join as join4 } from "path";
var BUNDLE_LOCK_NAME = ".lock";
var LEDGER_LOCK_TIMEOUT_MS = 200;
var LEDGER_LOCK_STALE_MS = 6e4;
var LOST_LOCK_RETRIES = 3;
var DEDUPE_WINDOW_MS = 1e4;
var LOCK_TIMEOUT_NOTE = "lock-timeout";
var AFTER_TORN_LINE_NOTE = "after-torn-line";
var TAIL_BYTES = 256 * 1024;
var BODY_HASH_EXCLUDED = /* @__PURE__ */ new Set([
  "ts",
  "recorded_at",
  "note",
  "prev_hash",
  "chain_note",
  "content_hash",
  "idempotency_key",
  "host_pid",
  "artifact_paths"
]);
function bundleLockPath(projectRoot, dirName) {
  return join4(projectRoot, featureDir(dirName), BUNDLE_LOCK_NAME);
}
function bodyHash(row) {
  const body = {};
  for (const key of Object.keys(row).sort()) {
    if (!BODY_HASH_EXCLUDED.has(key)) body[key] = row[key];
  }
  return createHash2("sha256").update(JSON.stringify(body)).digest("hex");
}
function textField(value) {
  return typeof value === "string" && value !== "" ? value : null;
}
function rowKey(change, sessionId, row) {
  const owner = textField(row.agent_id) ?? sessionId;
  const stage = textField(row.stage) ?? "-";
  const status = textField(row.event_status) ?? "-";
  const id = textField(row.tool_use_id) ?? textField(row.refusal_id);
  const final = id ?? bodyHash(row);
  return {
    key: `${change}:${owner}:${stage}:${String(row.kind)}:${status}:${final}`,
    byValue: id !== null
  };
}
function readFileTail(path2) {
  let fd;
  try {
    fd = openSync(path2, "r");
  } catch (error) {
    if (error.code === "ENOENT") return { text: "", endsClean: true };
    throw error;
  }
  try {
    const size = fstatSync(fd).size;
    const length = Math.min(size, TAIL_BYTES);
    const buffer = Buffer.alloc(length);
    readSync(fd, buffer, 0, length, size - length);
    const text = buffer.toString("utf8");
    return { text, endsClean: text === "" || text.endsWith("\n") };
  } finally {
    closeSync(fd);
  }
}
function parseRow(line) {
  try {
    const parsed = JSON.parse(line);
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}
function newestRow(lines) {
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    const row = parseRow(lines[index]);
    if (row !== null) return row;
  }
  return null;
}
function sameStageMoved(row, candidate) {
  return (row.stage ?? null) === (candidate.stage ?? null) && row.kind !== candidate.kind;
}
function existingDuplicate(lines, key, nowMs, candidate) {
  const stored = key.byValue ? JSON.stringify(key.key).slice(1, -1) : null;
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    const line = lines[index];
    if (stored !== null && !line.includes(stored)) continue;
    const row = parseRow(line);
    if (row === null) continue;
    if (row.idempotency_key !== key.key) {
      if (!key.byValue && sameStageMoved(row, candidate)) return null;
      continue;
    }
    if (key.byValue) return row;
    const at = Date.parse(String(row.recorded_at ?? ""));
    return !Number.isNaN(at) && Math.abs(nowMs - at) <= DEDUPE_WINDOW_MS ? row : null;
  }
  return null;
}
function openForAppend(path2, beforeCreate) {
  for (let created = false; ; created = true) {
    try {
      return openSync(path2, "a");
    } catch (error) {
      if (created || error.code !== "ENOENT") throw error;
    }
    beforeCreate();
    mkdirSync4(dirname3(path2), { recursive: true });
  }
}
function writeLine(path2, line, guard) {
  const fd = openForAppend(path2, guard);
  try {
    guard();
    writeSync(fd, line);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}
function appendRow(input, lock) {
  const { projectRoot, sessionId, dirName, now } = input;
  const row = {
    ...input.row,
    agent: input.row.agent ?? ORCHESTRATOR_AGENT
  };
  const path2 = join4(projectRoot, featureFilePath(dirName, "stageEvidence"));
  const change = featureChangeKey(dirName);
  const key = rowKey(change, sessionId, row);
  const tail = readFileTail(path2);
  const lines = tail.text.split("\n");
  const stampedAt = (now ?? (() => /* @__PURE__ */ new Date()))();
  const duplicate = row.kind === "verify" ? null : existingDuplicate(lines, key, stampedAt.getTime(), row);
  if (duplicate) return duplicate;
  const locked = lock !== null;
  const chain = {
    prev_hash: locked ? textField(newestRow(lines)?.content_hash) : null,
    ...locked ? {} : { chain_note: LOCK_TIMEOUT_NOTE },
    ...locked && !tail.endsClean ? { chain_note: AFTER_TORN_LINE_NOTE } : {}
  };
  const stamped = stampBundleRow({
    docType: STAGE_EVIDENCE_DOC_TYPE,
    change,
    sessionId,
    schemaVersion: STAGE_EVIDENCE_SCHEMA_VERSION,
    row: { ...row, idempotency_key: key.key, ...chain },
    validate: (candidate) => validateStageEvidenceRow(candidate),
    now: () => stampedAt
  });
  const guard = () => {
    if (lock) {
      lock.assertHeld();
      return;
    }
    const target = renamedBundle(projectRoot, dirName);
    if (target !== null) throw new BundleMoved(target);
  };
  writeLine(path2, `${tail.endsClean ? "" : "\n"}${JSON.stringify(stamped)}
`, guard);
  return stamped;
}
function renamedBundle(projectRoot, dirName) {
  if (existsSync3(join4(projectRoot, featureFilePath(dirName, "stageEvidence")))) return null;
  const ulid = parseFeatureDirName(dirName)?.ulid;
  if (!ulid) return null;
  const base = dirname3(join4(projectRoot, featureDir(dirName)));
  let names;
  try {
    names = readdirSync(base);
  } catch {
    return null;
  }
  const sameChange = names.filter((name) => parseFeatureDirName(name)?.ulid === ulid);
  const holding = (file) => (name) => existsSync3(join4(projectRoot, featureFilePath(name, file)));
  const target = sameChange.find(holding("stageEvidence")) ?? sameChange.find(holding("feature")) ?? sameChange.sort()[0];
  return target === void 0 || target === dirName ? null : target;
}
var BundleMoved = class extends Error {
  constructor(target) {
    super(`bundle moved to ${target}`);
    this.target = target;
  }
  target;
};
function appendWithoutLock(input) {
  const target = renamedBundle(input.projectRoot, input.dirName);
  if (target !== null) return appendWithoutLock({ ...input, dirName: target });
  try {
    return appendRow(input, null);
  } catch (error) {
    if (error instanceof BundleMoved) {
      return appendWithoutLock({ ...input, dirName: error.target });
    }
    throw error;
  }
}
function appendChainedStageRow(input) {
  const { projectRoot, dirName } = input;
  const moved = renamedBundle(projectRoot, dirName);
  if (moved !== null) return appendChainedStageRow({ ...input, dirName: moved });
  for (let attempt = 0; attempt < LOST_LOCK_RETRIES; attempt += 1) {
    let entered = false;
    try {
      return withOwnedFileLockSync(
        bundleLockPath(projectRoot, dirName),
        (lock) => {
          entered = true;
          const target = renamedBundle(projectRoot, dirName);
          if (target !== null) throw new BundleMoved(target);
          return appendRow(input, lock);
        },
        { timeoutMs: LEDGER_LOCK_TIMEOUT_MS, staleMs: LEDGER_LOCK_STALE_MS }
      );
    } catch (error) {
      if (error instanceof BundleMoved) {
        try {
          rmdirSync(join4(projectRoot, featureDir(dirName)));
        } catch {
        }
        return appendChainedStageRow({ ...input, dirName: error.target });
      }
      if (error instanceof FileLockLostError) {
        const target = renamedBundle(projectRoot, dirName);
        if (target !== null) return appendChainedStageRow({ ...input, dirName: target });
        continue;
      }
      if (entered && !(error instanceof FileLockTimeoutError)) throw error;
      break;
    }
  }
  return appendWithoutLock(input);
}

// src/decisions/scoring/auto.ts
init_esm_shims();
import { mkdirSync as mkdirSync5, readFileSync as readFileSync5, writeFileSync as writeFileSync3 } from "fs";
import { dirname as dirname4, join as join5 } from "path";

// src/decisions/scoring/agent-roles.ts
init_esm_shims();
function named(ids) {
  return ids.filter((id) => typeof id === "string" && id !== "");
}
function agentRoles(packet) {
  return {
    raised: named([packet.opened_by]),
    improved: named([...packet.retries?.improvers ?? [], packet.improvement?.agent]),
    rated: named([...packet.retries?.raters ?? [], packet.score_check?.rated_by]),
    checked: named([...packet.retries?.adjudicators ?? [], packet.adjudication?.agent_id])
  };
}
function improvementsProven(packet) {
  const retries = packet.retries;
  return retries?.solo !== true && (retries?.improvers ?? []).length >= (retries?.count ?? 0);
}
function withIndependence(packet) {
  return {
    ...packet,
    retries: {
      ...packet.retries ?? { count: 0, rounds: [], replaced: [] },
      independence: independenceOf(packet)
    }
  };
}
function independenceOf(packet) {
  const reasons = [];
  const count = packet.retries?.count ?? 0;
  if (packet.retries?.solo === true) {
    reasons.push("The raising agent improved and rated it, so there was no second agent.");
  }
  if ((packet.retries?.improvers ?? []).length < count) {
    reasons.push(
      "An agent id was missing for an improvement, so a different agent could not be proven."
    );
  }
  if (!packet.score_check?.rated_by) {
    reasons.push(
      `The ${count === 0 ? "first" : "last"} rating had no agent id, so a different agent could not be proven.`
    );
  }
  if (packet.adjudication?.status === "done" && !packet.adjudication.agent_id) {
    reasons.push("The last check had no agent id, so a different agent could not be proven.");
  }
  return { independent: reasons.length === 0, reasons };
}

// src/decisions/scoring/lenses.ts
init_esm_shims();
var LENS_VERSION = "2";
var CHECKS_PER_LENS = 5;
var STAR_BAR = 4;
var MUST_CAP = 3;
var SCRIPT_ANSWERED_CHECK = "4.5";
function lens(number, name, specs, never = false) {
  return {
    number,
    name,
    neverNotApplicable: never,
    checks: specs.map((spec, index) => {
      const [text, flag] = typeof spec === "string" ? [spec, void 0] : spec;
      return {
        id: `${number}.${index + 1}`,
        text,
        must: flag === "must",
        scriptAnswered: flag === "script"
      };
    })
  };
}
var LENSES = [
  lens(
    1,
    "Fits the request and past rulings",
    [
      ["It does what the request or acceptance criterion asks.", "must"],
      ["It contradicts no project rule or frozen invariant.", "must"],
      "It agrees with the owner's earlier answers on similar questions, or no similar one exists.",
      "It adds nothing the request did not ask for.",
      "It rests on no unproven assumption about users or usage. If it does, the assumption is written down and the answer is no."
    ],
    true
  ),
  lens(2, "Scales", [
    "Work grows no faster than the data or users do.",
    "It has no single shared lock, file or queue that every request waits on.",
    "Every list, loop, retry or fan-out has a limit.",
    "It runs correctly with more than one process or session at once.",
    "The usual path is no slower than today."
  ]),
  lens(3, "Easy to maintain", [
    "It reuses what exists where a match exists.",
    "It follows a pattern already used in this codebase.",
    "It adds no second source of truth.",
    "A later change to this behaviour touches one module.",
    "It leaves no dead code, temporary switch or manual upkeep behind."
  ]),
  lens(4, "Cost for the business", [
    "It adds no paid service or licence, or the request asked for one.",
    "It needs no new infrastructure.",
    "Running cost per use is no higher than today.",
    "It needs no recurring manual work.",
    [
      "No other option that does the full job leaves less behind to look after. The script answers this one from the counts.",
      "script"
    ]
  ]),
  lens(5, "Cost for users and agents", [
    "It adds no fee or paid account for the user.",
    "It adds no extra step or waiting time to the common task.",
    "It adds no model call or token use to the common path, or removes more than it adds.",
    "It needs no migration work from existing users.",
    "Any heavy work runs only when needed."
  ]),
  lens(6, "Easy to use, for business and users", [
    "It works with no setup.",
    "The words shown are plain and match the project's own terms.",
    "An error tells the person what to do next.",
    "It behaves like similar features already in the product.",
    "It works by keyboard and screen reader, and never relies on colour alone."
  ]),
  lens(7, "Plug and play", [
    "It sits behind an existing or clear boundary, so it can be swapped.",
    "It can be turned off or removed without touching other modules.",
    "Existing callers, files and settings keep working.",
    "It ties the project to no single vendor or host.",
    "It adds no new dependency, or the dependency is maintained and replaceable."
  ]),
  lens(
    8,
    "Secure for the business",
    [
      ["It opens no new access to business data, secrets or systems.", "must"],
      ["It weakens no existing check, gate or audit record.", "must"],
      "New input from outside is validated where it enters.",
      "It asks for the least permission that works.",
      "A misuse would be visible in a log or record."
    ],
    true
  ),
  lens(
    9,
    "Secure for users and agents",
    [
      ["One user or session cannot see or change another's data.", "must"],
      ["Text from files, web pages or tools is treated as data, never as instructions.", "must"],
      "No agent gains a power it did not have.",
      "A harmful action needs a person or a script to allow it.",
      "The default setting is the safe one."
    ],
    true
  ),
  lens(10, "Reliable", [
    "A failure half way leaves no broken state.",
    "Running it twice gives the same result.",
    "When something it depends on is down, it fails clearly.",
    "Existing data and files survive an upgrade.",
    "There is a known way back."
  ]),
  lens(11, "Provable", [
    ["A test can prove it works.", "must"],
    "A test can prove it fails safely.",
    "The test needs no live outside service.",
    "When it breaks in use, a record shows where.",
    "A reviewer can check the claim from the diff."
  ]),
  lens(
    13,
    "Private for users",
    [
      [
        "It does not track people without telling them, and no tracking is hidden in software with another purpose. Open, requested monitoring and an open record of who did an important action do not fail for being monitoring.",
        "must"
      ],
      ["It collects or shares no personal data beyond what was openly requested.", "must"],
      "Nothing personal is written to logs or tracked files.",
      "Data stays where it is kept today.",
      "Data can still be deleted when someone asks."
    ],
    true
  ),
  lens(
    14,
    "Private for the business",
    [
      [
        "It does not secretly watch the business or its staff. Open, requested monitoring and an open record of who did an important action do not fail for being monitoring.",
        "must"
      ],
      ["It lets no private business information reach anyone without access to it today.", "must"],
      "New code or packages carry a licence the project allows.",
      "Source code, plans and business figures go to no outside service, or the request asked for it.",
      "Nothing private to the business is written to logs or public files."
    ],
    true
  )
];
var PRIVACY_LENSES = [13, 14];
var RETIRED_LENSES = [
  lens(
    12,
    "Private and compliant",
    [
      ["It collects or shares no new personal data.", "must"],
      "Nothing personal is written to logs or tracked files.",
      "Data stays where it is kept today.",
      "New code or packages carry a licence the project allows.",
      "Data can still be deleted when someone asks."
    ],
    true
  )
];
var READABLE_LENSES = [...LENSES, ...RETIRED_LENSES].sort(
  (left, right) => left.number - right.number
);
var LENS_ORDER_FOR_TIES = [
  1,
  8,
  9,
  12,
  13,
  14,
  2,
  3,
  4,
  5,
  6,
  7,
  10,
  11
];
function lensByNumber(number) {
  return READABLE_LENSES.find((entry) => entry.number === number);
}

// src/decisions/scoring/retries.ts
init_esm_shims();

// src/decisions/scoring/score.ts
init_esm_shims();

// src/decisions/scoring/types.ts
init_esm_shims();
var CHECK_ANSWERS = ["yes", "no", "unknown"];
var UNDO_CLASSES = ["easy", "costly", "cannot"];
var LEFT_BEHIND_KINDS = [
  "files",
  "public_functions",
  "settings",
  "packages",
  "jobs"
];

// src/decisions/scoring/score.ts
var ScoringRefusal = class extends Error {
  constructor(message, options) {
    super(message, options);
    this.name = "ScoringRefusal";
  }
};
var NotYetRefusal = class extends ScoringRefusal {
  constructor(message, options) {
    super(message, options);
    this.name = "NotYetRefusal";
  }
};
function lensScoreFor(lens2, answers) {
  let yes = 0;
  let mustFailed2 = false;
  lens2.checks.forEach((check, index) => {
    if (answers[index] === "yes") yes += 1;
    else if (check.must) mustFailed2 = true;
  });
  return mustFailed2 ? Math.min(yes, MUST_CAP) : yes;
}
function missedChecksFor(lens2, answers) {
  return lens2.checks.filter((_, index) => answers[index] !== "yes").map((check) => check.id);
}
function cleanAnswers(lens2, input, scriptAnswer) {
  const given = input.answers ?? [];
  const scripted = lens2.checks.some((check) => check.id === SCRIPT_ANSWERED_CHECK);
  const expected = scripted ? CHECKS_PER_LENS - 1 : CHECKS_PER_LENS;
  const accepted = scripted ? [expected, CHECKS_PER_LENS] : [expected];
  if (!accepted.includes(given.length)) {
    throw new ScoringRefusal(
      `Lens ${lens2.number} needs ${expected} yes or no answers, and it has ${given.length}.`
    );
  }
  const answers = given.slice(0, expected);
  for (const [index, answer] of answers.entries()) {
    if (!CHECK_ANSWERS.includes(answer)) {
      throw new ScoringRefusal(
        `Lens ${lens2.number} check ${index + 1} must be yes, no or unknown, not "${String(answer)}".`
      );
    }
  }
  return scripted ? [...answers, scriptAnswer] : answers;
}
function buildLensScore(input, scriptAnswer) {
  const lens2 = lensByNumber(input.lens);
  if (lens2 === void 0) throw new ScoringRefusal(`Lens ${String(input.lens)} does not exist.`);
  const reason = typeof input.reason === "string" ? input.reason.trim() : "";
  if (reason === "") throw new ScoringRefusal(`Lens ${lens2.number} has no reason.`);
  if (input.applicable === false) {
    if (lens2.neverNotApplicable) {
      throw new ScoringRefusal(
        `Lens ${lens2.number} (${lens2.name}) can never be marked not applicable.`
      );
    }
    return {
      lens: lens2.number,
      applicable: false,
      score: null,
      answers: [],
      missed: [],
      reason,
      evidence: []
    };
  }
  const evidence = input.evidence ?? [];
  if (evidence.length === 0) throw new ScoringRefusal(`Lens ${lens2.number} has no evidence.`);
  const answers = cleanAnswers(lens2, input, scriptAnswer);
  return {
    lens: lens2.number,
    applicable: true,
    score: lensScoreFor(lens2, answers),
    answers,
    missed: missedChecksFor(lens2, answers),
    reason,
    ...input.short !== void 0 ? { short: input.short } : {},
    evidence
  };
}
function assertEveryLensRated(inputs) {
  const seen = /* @__PURE__ */ new Set();
  for (const input of inputs) {
    if (seen.has(input.lens)) throw new ScoringRefusal(`Lens ${input.lens} is rated twice.`);
    if (!LENSES.some((lens2) => lens2.number === input.lens)) {
      throw new ScoringRefusal(`Lens ${String(input.lens)} does not exist.`);
    }
    seen.add(input.lens);
  }
  const missing = LENSES.filter((lens2) => !seen.has(lens2.number)).map((lens2) => lens2.number);
  if (missing.length > 0) {
    throw new ScoringRefusal(
      `Lens ${missing.join(", ")} has no rating. All ${LENSES.length} lenses are needed.`
    );
  }
}
function scoreOption(inputs, scriptAnswer) {
  assertEveryLensRated(inputs);
  const lenses = inputs.map((input) => buildLensScore(input, scriptAnswer)).sort((left, right) => left.lens - right.lens);
  return summarize(lenses);
}
function summarize(lenses) {
  const rated = lenses.filter((entry) => entry.applicable && entry.score !== null);
  const stars = Math.min(...rated.map((entry) => entry.score));
  const lowest = weakestLens({ lenses });
  return {
    stars,
    lowest_lens: lowest?.lens ?? 1,
    missed_checks: lenses.reduce((sum, entry) => sum + entry.missed.length, 0),
    lenses
  };
}
function weakestLens(option) {
  const rated = option.lenses.filter((entry) => entry.applicable && entry.score !== null);
  return [...rated].sort(
    (left, right) => left.score - right.score || LENS_ORDER_FOR_TIES.indexOf(left.lens) - LENS_ORDER_FOR_TIES.indexOf(right.lens)
  )[0];
}
function recomputedStars(option) {
  const rebuilt = option.lenses.map((entry) => {
    const lens2 = lensByNumber(entry.lens);
    if (!entry.applicable || lens2 === void 0) return null;
    return lensScoreFor(lens2, entry.answers);
  });
  const rated = rebuilt.filter((value) => value !== null);
  return rated.length === 0 ? null : Math.min(...rated);
}
function scoresMatchAnswers(option) {
  const lensesMatch = option.lenses.every((entry) => {
    const lens2 = lensByNumber(entry.lens);
    if (lens2 === void 0) return false;
    if (!entry.applicable) return entry.score === null;
    return entry.score === lensScoreFor(lens2, entry.answers);
  });
  return lensesMatch && recomputedStars(option) === option.stars;
}
function weakestPointText(option) {
  const weakest = weakestLens(option);
  if (weakest === void 0) return "Not rated.";
  const lens2 = lensByNumber(weakest.lens);
  const missed = weakest.missed[0];
  const check = lens2?.checks.find((entry) => entry.id === missed);
  const base = `${lens2?.name ?? `Lens ${weakest.lens}`}: ${weakest.reason}`;
  return check && weakest.score !== null && weakest.score < 5 ? `${base} (misses: ${check.text})` : base;
}

// src/decisions/scoring/retries.ts
var MAX_RETRIES = 3;
function optionsBelowBar(scores) {
  return Object.entries(scores).filter(([, score]) => score.stars < STAR_BAR).map(([key]) => key);
}
function retryStatus(scores, retries) {
  const used = retries?.count ?? 0;
  const belowBar = scores ? optionsBelowBar(scores) : [];
  const exhausted = used >= MAX_RETRIES;
  return {
    needsRetry: belowBar.length > 0 && !exhausted,
    retriesUsed: used,
    retriesLeft: Math.max(0, MAX_RETRIES - used),
    exhausted,
    belowBar
  };
}
function citedLines(score) {
  const cited = /* @__PURE__ */ new Set();
  for (const lens2 of score.lenses) {
    for (const pointer of lens2.evidence) {
      if (pointer.kind === "file") cited.add(lineKey(pointer));
    }
  }
  return cited;
}
function lineKey(pointer) {
  return `${pointer.path}:${pointer.line ?? ""}`;
}
function hasNewLine(evidence, cited) {
  return evidence.some((pointer) => pointer.kind === "file" && !cited.has(lineKey(pointer)));
}
function holdRises(before, after, optionKey) {
  const held = [];
  const cited = citedLines(before);
  const lenses = after.lenses.map((lens2) => {
    const earlier = before.lenses.find((entry) => entry.lens === lens2.lens);
    if (!earlier || !lens2.applicable || lens2.score === null) return lens2;
    const earlierScore = earlier.applicable && earlier.score !== null ? earlier.score : -1;
    if (lens2.score <= earlierScore) return lens2;
    if (hasNewLine(lens2.evidence, cited)) return lens2;
    held.push({ option_key: optionKey, lens: lens2.lens });
    return earlier;
  });
  return held.length === 0 ? { score: after, held } : { score: summarize(lenses), held };
}
function firstRound(scores) {
  return {
    scores,
    retries: { count: 0, rounds: [{ round: 0, scores, changed: {} }], replaced: [] }
  };
}
function holdUnchanged(previous, next, changedKeys) {
  const held = [];
  const scores = {};
  for (const [key, score] of Object.entries(next)) {
    const before = previous[key];
    if (!before || changedKeys.has(key)) {
      scores[key] = score;
      continue;
    }
    const outcome = holdRises(before, score, key);
    scores[key] = outcome.score;
    held.push(...outcome.held);
  }
  return { scores, held };
}
function replaceRound(previous, retries, next) {
  const { scores, held } = holdUnchanged(previous, next, /* @__PURE__ */ new Set());
  const earlier = retries.rounds.map(
    (entry, index) => index === retries.rounds.length - 1 ? { ...entry, replaced: true } : entry
  );
  return {
    scores,
    retries: {
      ...retries,
      rounds: [
        ...earlier,
        { round: retries.count, scores, changed: {}, ...held.length > 0 ? { held } : {} }
      ],
      rated_again: true
    }
  };
}
function nextRound(previous, retries, next) {
  const status = retryStatus(previous, retries);
  if (status.belowBar.length === 0) {
    throw new NotYetRefusal(
      "Every option already has 4 stars or more, so no retry starts and the rating stays as it is."
    );
  }
  if (retries.count >= MAX_RETRIES) {
    throw new NotYetRefusal(
      `A fourth retry is refused. The ${MAX_RETRIES} retries are used, so the top rated option stands and a person decides.`
    );
  }
  const { scores, held } = holdUnchanged(previous, next.scores, next.changedKeys);
  const round = retries.count + 1;
  const replaced = [...retries.replaced];
  for (const [key, score] of Object.entries(previous)) {
    if (scores[key]) continue;
    const reason = next.replaced.find((entry) => entry.option_key === key)?.why?.trim();
    if (!reason) {
      throw new ScoringRefusal(
        `Option ${key} is gone from the new rating with no reason. A replaced option needs a reason.`
      );
    }
    replaced.push({
      option_key: key,
      label: next.labelOf(key),
      why: reason,
      round,
      stars: score.stars,
      scores: score
    });
  }
  return {
    scores,
    retries: {
      ...retries,
      count: round,
      rounds: [
        ...retries.rounds,
        { round, scores, changed: next.changed, ...held.length > 0 ? { held } : {} }
      ],
      replaced
    }
  };
}

// src/decisions/scoring/sensitive.ts
init_esm_shims();

// src/planning/slicing.ts
init_esm_shims();

// node_modules/.pnpm/minimatch@11.0.9/node_modules/minimatch/dist/esm/index.js
init_esm_shims();

// node_modules/.pnpm/brace-expansion@5.0.13/node_modules/brace-expansion/dist/esm/index.js
init_esm_shims();

// node_modules/.pnpm/balanced-match@4.0.4/node_modules/balanced-match/dist/esm/index.js
init_esm_shims();
var range = (a, b, str) => {
  let begs, beg, left, right = void 0, result;
  let ai = str.indexOf(a);
  let bi = str.indexOf(b, ai + 1);
  let i = ai;
  if (ai >= 0 && bi > 0) {
    if (a === b) {
      return [ai, bi];
    }
    begs = [];
    left = str.length;
    while (i >= 0 && !result) {
      if (i === ai) {
        begs.push(i);
        ai = str.indexOf(a, i + 1);
      } else if (begs.length === 1) {
        const r = begs.pop();
        if (r !== void 0)
          result = [r, bi];
      } else {
        beg = begs.pop();
        if (beg !== void 0 && beg < left) {
          left = beg;
          right = bi;
        }
        bi = str.indexOf(b, i + 1);
      }
      i = ai < bi && ai >= 0 ? ai : bi;
    }
    if (begs.length && right !== void 0) {
      result = [left, right];
    }
  }
  return result;
};

// node_modules/.pnpm/brace-expansion@5.0.13/node_modules/brace-expansion/dist/esm/index.js
var escSlash = "\0SLASH" + Math.random().toFixed(16) + "\0";
var escOpen = "\0OPEN" + Math.random().toFixed(16) + "\0";
var escClose = "\0CLOSE" + Math.random().toFixed(16) + "\0";
var escComma = "\0COMMA" + Math.random().toFixed(16) + "\0";
var escPeriod = "\0PERIOD" + Math.random().toFixed(16) + "\0";
var escSlashPattern = new RegExp(escSlash, "g");
var escOpenPattern = new RegExp(escOpen, "g");
var escClosePattern = new RegExp(escClose, "g");
var escCommaPattern = new RegExp(escComma, "g");
var escPeriodPattern = new RegExp(escPeriod, "g");
var slashPattern = /\\\\/g;
var openPattern = /\\{/g;
var closePattern = /\\}/g;
var commaPattern = /\\,/g;
var periodPattern = /\\\./g;
var EXPANSION_MAX = 1e5;
var EXPANSION_MAX_LENGTH = 4e6;
var EXPANSION_MAX_DEPTH = 1e3;
var EXPANSION_MAX_REWRITES = 1e3;
var EXPANSION_MAX_STEPS = 2e7;
var CALL_STEPS = 16;
function numeric(str) {
  return !isNaN(str) ? parseInt(str, 10) : str.charCodeAt(0);
}
function escapeBraces(str) {
  return str.replace(slashPattern, escSlash).replace(openPattern, escOpen).replace(closePattern, escClose).replace(commaPattern, escComma).replace(periodPattern, escPeriod);
}
function unescapeBraces(str) {
  return str.replace(escSlashPattern, "\\").replace(escOpenPattern, "{").replace(escClosePattern, "}").replace(escCommaPattern, ",").replace(escPeriodPattern, ".");
}
function pushAll(target, items) {
  for (let i = 0; i < items.length; i++) {
    target.push(items[i]);
  }
}
function balancedWithBudget(str, masked, budget) {
  if (budget.remaining < 0) {
    return void 0;
  }
  const r = range("{", "}", masked);
  const unmatched = r !== void 0 && masked.indexOf("{") < r[0];
  budget.remaining -= r && !unmatched ? r[1] + 1 : str.length;
  if (!r || budget.remaining < 0) {
    return void 0;
  }
  return {
    end: r[1],
    pre: str.slice(0, r[0]),
    body: str.slice(r[0] + 1, r[1]),
    post: str.slice(r[1] + 1),
    unmatched
  };
}
function maskUnmatchedOpens(masked, budget) {
  budget.remaining -= masked.length;
  const open = [];
  for (let i = 0; i < masked.length; i++) {
    const c = masked.charCodeAt(i);
    if (c === 123) {
      open.push(i);
    } else if (c === 125 && open.length) {
      open.pop();
    }
  }
  let out = "";
  let last = 0;
  for (let i = 0; i < open.length; i++) {
    const at = open[i];
    out += masked.slice(last, at) + "\0";
    last = at + 1;
  }
  return out + masked.slice(last);
}
function commaSetFollows(str, budget) {
  budget.remaining -= str.length;
  if (budget.remaining < 0) {
    return false;
  }
  let close = false;
  for (let i = str.length - 1; i >= 0; i--) {
    const c = str.charCodeAt(i);
    if (c === 125) {
      close = true;
    } else if (c === 10 || c === 13 || c === 8232 || c === 8233) {
      close = false;
    } else if (c === 44 && close && str.charCodeAt(i + 1) !== 44) {
      return true;
    }
  }
  return false;
}
function parseCommaParts(str, budget) {
  const parts = [];
  let carry = "";
  for (; ; ) {
    const m = balancedWithBudget(str, str, budget);
    if (budget.remaining < 0) {
      return void 0;
    }
    if (!m) {
      const tail = str.split(",");
      tail[0] = carry + tail[0];
      pushAll(parts, tail);
      return parts;
    }
    const { pre, body, post } = m;
    const p = pre.split(",");
    p[0] = carry + p[0];
    p[p.length - 1] += "{" + body + "}";
    if (!post.length) {
      pushAll(parts, p);
      return parts;
    }
    carry = p.pop();
    pushAll(parts, p);
    str = post;
  }
}
function bound(value, fallback) {
  return value === void 0 || isNaN(value) ? fallback : value;
}
function expand(str, options = {}) {
  if (!str) {
    return [];
  }
  const max = bound(options.max, EXPANSION_MAX);
  const maxLength = bound(options.maxLength, EXPANSION_MAX_LENGTH);
  const maxDepth = bound(options.maxDepth, EXPANSION_MAX_DEPTH);
  const maxRewrites = bound(options.maxRewrites, EXPANSION_MAX_REWRITES);
  const maxSteps = bound(options.maxSteps, EXPANSION_MAX_STEPS);
  if (str.slice(0, 2) === "{}") {
    str = "\\{\\}" + str.slice(2);
  }
  return expand_(escapeBraces(str), max, maxLength, maxDepth, 0, maxRewrites, { remaining: maxSteps }, true).map(unescapeBraces);
}
function embrace(str) {
  return "{" + str + "}";
}
function isPadded(el) {
  return /^-?0\d/.test(el);
}
function lte(i, y) {
  return i <= y;
}
function gte(i, y) {
  return i >= y;
}
function combine(acc, pre, values, max, maxLength, dropEmpties, budget) {
  const out = [];
  let length = 0;
  let nonEmpty;
  outer: for (let a = 0; a < acc.length; a++) {
    const prefix2 = acc[a] + pre;
    let vs = values;
    if (dropEmpties && !prefix2) {
      if (!nonEmpty)
        nonEmpty = values.filter((v) => v);
      vs = nonEmpty;
    }
    for (let v = 0; v < vs.length; v++) {
      if (out.length >= max)
        break outer;
      const expansion = prefix2 + vs[v];
      if (length + expansion.length > maxLength)
        break outer;
      out.push(expansion);
      length += expansion.length;
    }
  }
  budget.remaining -= out.length;
  return out;
}
function expandSequence(body, isAlphaSequence, max, maxLength, budget) {
  const n = body.split(/\.\./);
  const N = [];
  if (n[0] === void 0 || n[1] === void 0) {
    return N;
  }
  const x = numeric(n[0]);
  const y = numeric(n[1]);
  const width = Math.max(n[0].length, n[1].length);
  let incr = n.length === 3 && n[2] !== void 0 ? Math.max(Math.abs(numeric(n[2])), 1) : 1;
  let test = lte;
  const reverse = y < x;
  if (reverse) {
    incr *= -1;
    test = gte;
  }
  const pad = n.some(isPadded);
  const cost = pad ? width : 1;
  let length = 0;
  for (let i = x; test(i, y) && N.length < max; i += incr) {
    budget.remaining -= cost;
    if (budget.remaining < 0) {
      return void 0;
    }
    let c;
    if (isAlphaSequence) {
      c = String.fromCharCode(i);
      if (c === "\\") {
        c = "";
      }
    } else {
      c = String(i);
      if (pad) {
        const need = width - c.length;
        if (need > 0) {
          const z = new Array(need + 1).join("0");
          if (i < 0) {
            c = "-" + z + c.slice(1);
          } else {
            c = z + c;
          }
        }
      }
    }
    if (length + c.length > maxLength)
      break;
    N.push(c);
    length += c.length;
  }
  return N;
}
function expand_(str, max, maxLength, maxDepth, depth, maxRewrites, budget, isTop) {
  budget.remaining -= CALL_STEPS;
  if (depth > maxDepth) {
    return [str];
  }
  let acc = [""];
  let rewrites = 0;
  let dropEmpties = false;
  let firstGroup = true;
  let masked = str;
  for (; ; ) {
    const m = balancedWithBudget(str, masked, budget);
    if (!m) {
      return combine(acc, str, [""], max, maxLength, dropEmpties, budget);
    }
    if (m.unmatched) {
      masked = maskUnmatchedOpens(masked, budget);
    }
    const pre = m.pre;
    const literal2 = () => combine(acc, pre + "{" + m.body + "}" + m.post, [""], max, maxLength, dropEmpties, budget);
    if (/\$$/.test(pre)) {
      acc = combine(acc, pre + "{" + m.body + "}", [""], max, maxLength, dropEmpties && !m.post.length, budget);
      firstGroup = false;
      if (!m.post.length)
        break;
      str = m.post;
      masked = masked.slice(m.end + 1);
      continue;
    }
    const isNumericSequence = /^-?\d+\.\.-?\d+(?:\.\.-?\d+)?$/.test(m.body);
    const isAlphaSequence = /^[a-zA-Z]\.\.[a-zA-Z](?:\.\.-?\d+)?$/.test(m.body);
    const isSequence = isNumericSequence || isAlphaSequence;
    const isOptions = m.body.indexOf(",") >= 0;
    if (!isSequence && !isOptions) {
      if (rewrites < maxRewrites && commaSetFollows(m.post, budget)) {
        rewrites++;
        str = m.pre + "{" + m.body + escClose + m.post;
        masked = masked.slice(0, m.end) + escClose + masked.slice(m.end + 1);
        isTop = true;
        continue;
      }
      return literal2();
    }
    if (firstGroup) {
      dropEmpties = isTop && !isSequence;
      firstGroup = false;
    }
    let values;
    if (isSequence) {
      values = expandSequence(m.body, isAlphaSequence, max, maxLength, budget);
      if (!values) {
        return literal2();
      }
    } else {
      let n = parseCommaParts(m.body, budget);
      if (!n) {
        return literal2();
      }
      if (n.length === 1 && n[0] !== void 0) {
        n = expand_(n[0], max, maxLength, maxDepth, depth + 1, maxRewrites, budget, false).map(embrace);
        if (budget.remaining < 0) {
          return literal2();
        }
        if (n.length === 1) {
          const next2 = combine(acc, pre + n[0], [""], max, maxLength, dropEmpties && !m.post.length, budget);
          if (budget.remaining < 0) {
            return literal2();
          }
          acc = next2;
          if (!m.post.length)
            break;
          str = m.post;
          masked = masked.slice(m.end + 1);
          continue;
        }
      }
      let dropsEmpties = dropEmpties && !m.post.length && !pre;
      for (let d = 0; dropsEmpties && d < acc.length; d++) {
        if (acc[d]) {
          dropsEmpties = false;
        }
      }
      values = [];
      let valuesLength = 0;
      outer: for (let j = 0; j < n.length; j++) {
        const expanded = expand_(n[j], max, maxLength, maxDepth, depth + 1, maxRewrites, budget, false);
        if (budget.remaining < 0) {
          return literal2();
        }
        for (let k = 0; k < expanded.length; k++) {
          const v = expanded[k];
          if (dropsEmpties && !v)
            continue;
          if (values.length >= max || valuesLength + v.length > maxLength) {
            break outer;
          }
          values.push(v);
          valuesLength += v.length;
        }
      }
    }
    const next = combine(acc, pre, values, max, maxLength, dropEmpties && !m.post.length, budget);
    if (budget.remaining < 0) {
      return literal2();
    }
    acc = next;
    if (!m.post.length)
      break;
    str = m.post;
    masked = masked.slice(m.end + 1);
  }
  return acc;
}

// node_modules/.pnpm/@isaacs+nonrecursive-glob-match@1.1.0/node_modules/@isaacs/nonrecursive-glob-match/dist/esm/index.js
init_esm_shims();

// node_modules/.pnpm/@isaacs+nonrecursive-glob-match@1.1.0/node_modules/@isaacs/nonrecursive-glob-match/dist/esm/numeric-range.js
init_esm_shims();
var digit = (a, b) => a === b ? { t: "lit", ch: String(a) } : { t: "class", re: new RegExp(`^[${a}-${b}]$`) };
var prefix = (d, alts) => alts.map((s) => [digit(d, d), ...s]);
var fixed = (a, b) => {
  if (!a)
    return [[]];
  let lo = +a[0];
  let hi = +b[0];
  const ra = a.slice(1);
  const rb = b.slice(1);
  if (lo === hi)
    return prefix(lo, fixed(ra, rb));
  const zeros = "0".repeat(ra.length);
  const nines = "9".repeat(ra.length);
  const out = [];
  if (ra !== zeros)
    out.push(...prefix(lo++, fixed(ra, nines)));
  const last = rb === nines ? [] : prefix(hi--, fixed(zeros, rb));
  if (lo <= hi) {
    out.push([digit(lo, hi), ...Array.from(ra, () => digit(0, 9))]);
  }
  out.push(...last);
  return out;
};
var nonneg = (a, b, width) => {
  if (width) {
    return fixed(String(a).padStart(width, "0"), String(b).padStart(width, "0"));
  }
  const out = [];
  for (let len = String(a).length; len <= String(b).length; len++) {
    const lo = Math.max(a, len === 1 ? 0 : 10 ** (len - 1));
    const hi = Math.min(b, 10 ** len - 1);
    out.push(...fixed(String(lo), String(hi)));
  }
  return out;
};
var numericRange = (loStr, hiStr) => {
  let lo = Number(loStr);
  let hi = Number(hiStr);
  if (!Number.isSafeInteger(lo) || !Number.isSafeInteger(hi))
    return;
  if (lo > hi)
    [lo, hi] = [hi, lo];
  const padded = /^-?0\d/.test(loStr) || /^-?0\d/.test(hiStr);
  const width = padded ? Math.max(loStr.length, hiStr.length) : 0;
  const out = [];
  if (lo < 0) {
    const neg = nonneg(Math.max(-hi, 1), -lo, width && width - 1);
    out.push(...neg.map((s) => [{ t: "lit", ch: "-" }, ...s]));
  }
  if (hi >= 0)
    out.push(...nonneg(Math.max(lo, 0), hi, width));
  return out;
};

// node_modules/.pnpm/@isaacs+nonrecursive-glob-match@1.1.0/node_modules/@isaacs/nonrecursive-glob-match/dist/esm/parse-class.js
init_esm_shims();
var posixClasses = {
  "[:alnum:]": ["\\p{L}\\p{Nl}\\p{Nd}"],
  "[:alpha:]": ["\\p{L}\\p{Nl}"],
  "[:ascii:]": ["\\x00-\\x7f"],
  "[:blank:]": ["\\p{Zs}\\t"],
  "[:cntrl:]": ["\\p{Cc}"],
  "[:digit:]": ["\\p{Nd}"],
  "[:graph:]": ["\\p{Z}\\p{C}", true],
  "[:lower:]": ["\\p{Ll}"],
  "[:print:]": ["\\p{C}", true],
  "[:punct:]": ["\\p{P}\\p{S}"],
  "[:space:]": ["\\p{Z}\\t\\r\\n\\v\\f"],
  "[:upper:]": ["\\p{Lu}"],
  "[:word:]": ["\\p{L}\\p{Nl}\\p{Nd}\\p{Pc}"],
  "[:xdigit:]": ["A-Fa-f0-9"]
};
var braceEscape = (s) => s.replace(/[[\]\\-]/g, "\\$&");
var noMatch = /$./;
var parseClass = (glob, position, nocase = false, form) => {
  const norm = (c) => {
    const n = form ? c.normalize(form) : c;
    return [...n].length === 1 ? n : c;
  };
  const pos = position;
  if (glob.charAt(pos) !== "[") {
    throw new Error("not in a brace expression");
  }
  const ranges = [];
  const negs = [];
  let i = pos + 1;
  let sawStart = false;
  let escaping = false;
  let negate = false;
  let endPos = pos;
  let rangeStart = "";
  WHILE: while (i < glob.length) {
    const c = String.fromCodePoint(glob.codePointAt(i));
    if ((c === "!" || c === "^") && i === pos + 1) {
      negate = true;
      i++;
      continue;
    }
    if (c === "]" && sawStart && !escaping) {
      endPos = i + 1;
      break;
    }
    sawStart = true;
    if (c === "\\") {
      if (!escaping) {
        escaping = true;
        i++;
        continue;
      }
    }
    if (c === "[" && !escaping) {
      for (const [cls, [unip, neg]] of Object.entries(posixClasses)) {
        if (glob.startsWith(cls, i)) {
          if (rangeStart) {
            return [noMatch, glob.length - pos];
          }
          i += cls.length;
          if (neg)
            negs.push(unip);
          else
            ranges.push(unip);
          continue WHILE;
        }
      }
    }
    escaping = false;
    const n = norm(c);
    if (rangeStart) {
      if (n.codePointAt(0) > rangeStart.codePointAt(0)) {
        ranges.push(braceEscape(rangeStart) + "-" + braceEscape(n));
      } else if (n === rangeStart) {
        ranges.push(braceEscape(n));
      }
      rangeStart = "";
      i += c.length;
      continue;
    }
    if (glob.startsWith("-]", i + c.length)) {
      ranges.push(braceEscape(n + "-"));
      i += c.length + 1;
      continue;
    }
    if (glob.startsWith("-", i + c.length)) {
      rangeStart = n;
      i += c.length + 1;
      continue;
    }
    ranges.push(braceEscape(n));
    i += c.length;
  }
  if (endPos < i) {
    return [noMatch, 0];
  }
  if (!ranges.length && !negs.length) {
    return [noMatch, glob.length - pos];
  }
  const sranges = "[" + (negate ? "^" : "") + ranges.join("") + "]";
  const snegs = "[" + (negate ? "" : "^") + negs.join("") + "]";
  const comb = "^" + (ranges.length && negs.length ? "(" + sranges + "|" + snegs + ")" : ranges.length ? sranges : snegs);
  return [new RegExp(comb, nocase ? "iu" : "u"), endPos - pos];
};

// node_modules/.pnpm/@isaacs+nonrecursive-glob-match@1.1.0/node_modules/@isaacs/nonrecursive-glob-match/dist/esm/index.js
var MATCH = { t: "match", id: 0 };
var extTypes = "!?+*@";
var lit = (ch) => ({ t: "lit", ch });
var reEscape = (s) => s.replace(/[\\^$.*+?()[\]{}|/]/g, "\\$&");
var newFoldRe = (s) => new RegExp(`^${reEscape(s)}$`, "iu");
var foldCache = /* @__PURE__ */ new Map();
var foldRe = (ch) => {
  let re = foldCache.get(ch);
  if (!re) {
    re = newFoldRe(ch);
    if (foldCache.size >= 1e3)
      foldCache.clear();
    foldCache.set(ch, re);
  }
  return re;
};
var litMatch = (l, c) => {
  if (c === l.ch)
    return true;
  if (!l.re)
    return false;
  const code = c.charCodeAt(0);
  if (code >= 128)
    return l.re.test(c);
  const ascii = l.ascii ??= new Uint8Array(128);
  ascii[code] ||= l.re.test(c) ? 1 : 2;
  return ascii[code] === 1;
};
var tokenize = (p, nocase, noext, form, mark) => {
  const toks = [];
  for (let i = 0; i < p.length; ) {
    const c = String.fromCodePoint(p.codePointAt(i));
    if (mark) {
      const m = c === "\\" && p.startsWith(mark, i + 1) ? 1 : 0;
      if (m || c === mark) {
        const start = i + m + mark.length;
        const end = p.indexOf(mark, start);
        const r = /^(-?\d+)\.\.(-?\d+)$/.exec(p.slice(start, end));
        const alts = end !== -1 && r && numericRange(r[1], r[2]);
        if (alts) {
          toks.push({ t: "ext", type: "@", alts });
          i = end + mark.length;
          continue;
        }
      }
    }
    if (c === "\\") {
      const e = p.codePointAt(i + 1);
      const ch = e === void 0 ? c : String.fromCodePoint(e);
      toks.push(lit(ch));
      i += 1 + ch.length;
      continue;
    }
    if (c === "[") {
      const [re, consumed] = parseClass(p, i, nocase, form);
      if (consumed) {
        toks.push({ t: "class", re });
        i += consumed;
        continue;
      }
    }
    if (!noext && extTypes.includes(c) && p[i + 1] === "(") {
      toks.push({ t: "open", type: c });
      i += 2;
      continue;
    }
    toks.push(!noext && c === "|" ? { t: "bar" } : !noext && c === ")" ? { t: "close" } : c === "*" ? { t: "star" } : c === "?" ? { t: "any" } : lit(c));
    i += c.length;
  }
  return toks;
};
var pair = (toks) => {
  const pairs = /* @__PURE__ */ new Map();
  const stack = [];
  toks.forEach((tok, i) => {
    if (tok.t === "open")
      stack.push(i);
    else if (tok.t === "close" && stack.length)
      pairs.set(stack.pop(), i);
  });
  return pairs;
};
var build = (toks, pairs, start, end, top) => {
  let seq = [];
  const alts = [seq];
  for (let i = start; i < end; i++) {
    const tok = toks[i];
    const close = pairs.get(i);
    if (tok.t === "open" && close !== void 0) {
      const sub = build(toks, pairs, i + 1, close, false);
      seq.push({ t: "ext", type: tok.type, alts: sub });
      i = close;
    } else if (tok.t === "bar" && !top) {
      alts.push(seq = []);
    } else if (tok.t === "open") {
      seq.push(lit(tok.type), lit("("));
    } else if (tok.t === "bar") {
      seq.push(lit("|"));
    } else if (tok.t === "close") {
      seq.push(lit(")"));
    } else {
      seq.push(tok);
    }
  }
  return alts;
};
var normalize = (items, form) => {
  const out = [];
  let run = "";
  const flush = () => {
    for (const ch of run.normalize(form))
      out.push(lit(ch));
    run = "";
  };
  for (const it of items) {
    if (it.t === "lit") {
      run += it.ch;
      continue;
    }
    flush();
    out.push(it.t === "ext" ? { ...it, alts: it.alts.map((a) => normalize(a, form)) } : it);
  }
  flush();
  return out;
};
var compile = (items, nocase) => {
  let id = 1;
  const split = (out) => ({ t: "split", id: id++, out });
  const seq = (items2, next) => items2.reduceRight((next2, it) => item(it, next2), next);
  const item = (it, next) => {
    switch (it.t) {
      case "lit":
        const re = nocase ? foldRe(it.ch) : void 0;
        return { t: "lit", id: id++, ch: it.ch, re, next };
      case "any":
      case "star":
        return { t: it.t, id: id++, next };
      case "class":
        return { t: "class", id: id++, re: it.re, next };
    }
    const alts = (next2) => it.alts.map((a) => seq(a, next2));
    switch (it.type) {
      case "@":
        return split(alts(next));
      case "?":
        return split([next, ...alts(next)]);
      case "!":
        return { t: "neg", id: id++, sub: split(alts(MATCH)), next };
    }
    const after = split([]);
    const entry = split(alts(after));
    after.out.push(next, entry);
    return it.type === "*" ? after : entry;
  };
  const start = seq(items, MATCH);
  return [start, id];
};
var show = (start) => {
  const lines = [];
  const seen = /* @__PURE__ */ new Set();
  const ref = (n) => n.t === "match" ? "match" : String(n.id);
  const walk = (n, indent) => {
    if (n.t === "match" || seen.has(n))
      return;
    seen.add(n);
    const line = (desc) => lines.push(`${indent}${n.id}: ${desc}`);
    switch (n.t) {
      case "split":
        line(`split -> ${n.out.map(ref).join(", ")}`);
        for (const o of n.out)
          walk(o, indent);
        return;
      case "neg":
        line(`!(${ref(n.sub)}) -> ${ref(n.next)}`);
        walk(n.sub, indent + "  ");
        return walk(n.next, indent);
      case "lit":
        line(`${JSON.stringify(n.ch)} -> ${ref(n.next)}`);
        break;
      case "class":
        line(`${n.re} -> ${ref(n.next)}`);
        break;
      default:
        line(`${n.t === "any" ? "?" : "*"} -> ${ref(n.next)}`);
    }
    walk(n.next, indent);
  };
  walk(start, "");
  return [`start -> ${ref(start)}`, ...lines].join("\n");
};
var State = class {
  // set by the Sim, to mark the nodes that this state has
  gen;
  threads = [];
  match = false;
  runs = [];
  // the sorted ids of the threads, with 0 for a match, once the
  // state is done
  ids = [];
  constructor(gen) {
    this.gen = gen;
  }
  // no threads, so nothing more can match
  get dead() {
    return !this.threads.length && !this.match && !this.runs.length;
  }
};
var sameState = (a, b) => {
  if (a.ids.length !== b.ids.length)
    return false;
  if (a.runs.length !== b.runs.length)
    return false;
  if (a.ids.some((id, i) => id !== b.ids[i]))
    return false;
  return a.runs.every((r) => b.runs.some((o) => o.neg === r.neg && sameState(o.state, r.state)));
};
var marks = (size) => ({
  has: new Float64Array(size),
  seen: new Float64Array(size),
  gen: 0
});
var Sim = class {
  // `.` and `..` only match literal dots, even with `dot:true`
  dots;
  // the string starts with `.`, and `dot:true` is not set
  dotStart;
  #marks;
  constructor(dots, dotStart, marks2) {
    this.dots = dots;
    this.dotStart = dotStart;
    this.#marks = marks2;
  }
  state() {
    return new State(++this.#marks.gen);
  }
  // sort the ids of a state, once it has all of its threads
  done(state) {
    state.ids = state.threads.map((n) => n.id).sort((a, b) => a - b);
    if (state.match)
      state.ids.unshift(MATCH.id);
    return state;
  }
  // true the first time that the state walks through the node, so
  // that loops in the graph stop
  #visit(state, node) {
    const { seen } = this.#marks;
    if (seen[node.id] === state.gen)
      return false;
    seen[node.id] = state.gen;
    return true;
  }
  #addThread(state, node) {
    const { has } = this.#marks;
    if (has[node.id] === state.gen)
      return false;
    has[node.id] = state.gen;
    state.threads.push(node);
    return true;
  }
  // wildcards only match a leading dot if `dot:true`. In a negated
  // sub-pattern, this does not apply, because the negation itself
  // can not match a leading dot.
  restricted(i, top) {
    return top && (this.dots || this.dotStart && i === 0);
  }
  add(state, node, i, top) {
    switch (node.t) {
      case "split":
        if (!this.#visit(state, node))
          return;
        for (const o of node.out)
          this.add(state, o, i, top);
        return;
      case "neg":
        if (!this.#visit(state, node))
          return;
        const sub = this.state();
        this.add(sub, node.sub, i, false);
        this.done(sub);
        return this.addRun(state, { t: "run", neg: node, state: sub }, i, top);
      case "star":
        if (this.restricted(i, top))
          return;
        if (this.#addThread(state, node))
          this.add(state, node.next, i, top);
        return;
      case "match":
        state.match = true;
        return;
      default:
        this.#addThread(state, node);
    }
  }
  addRun(state, run, i, top) {
    for (const r of state.runs) {
      if (r.neg === run.neg && sameState(r.state, run.state))
        return;
    }
    state.runs.push(run);
    if (!run.state.match) {
      this.add(state, run.neg.next, i, top);
    }
  }
  // the threads after char `c`, at index `i`
  step(state, c, i, top) {
    const next = this.state();
    for (const th of state.threads) {
      switch (th.t) {
        case "lit":
          if (litMatch(th, c)) {
            this.add(next, th.next, i + 1, top);
          }
          break;
        case "any":
          if (!this.restricted(i, top))
            this.add(next, th.next, i + 1, top);
          break;
        case "class":
          if (!this.restricted(i, top) && th.re.test(c)) {
            this.add(next, th.next, i + 1, top);
          }
          break;
        case "star":
          if (!this.restricted(i, top))
            this.add(next, th, i + 1, top);
      }
    }
    if (!this.restricted(i, top)) {
      for (const run of state.runs) {
        if (run.state.dead) {
          this.addRun(next, run, i + 1, top);
          continue;
        }
        const sub = this.step(run.state, c, i, false);
        this.addRun(next, { t: "run", neg: run.neg, state: sub }, i + 1, top);
      }
    }
    return this.done(next);
  }
};
var stateKey = (state) => {
  const ids = state.ids.join();
  if (!state.runs.length)
    return ids;
  const runs = state.runs.map((r) => `${r.neg.id}(${stateKey(r.state)})`);
  return `${ids}|${runs.sort().join("|")}`;
};
var DFA_BUDGET = 1 << 18;
var Dfa = class {
  #start;
  #states = /* @__PURE__ */ new Map();
  #size = 0;
  #plain;
  #dotStart;
  #sim;
  #dotSim;
  constructor(start, marks2) {
    this.#start = start;
    this.#sim = new Sim(false, false, marks2);
    this.#dotSim = new Sim(false, true, marks2);
  }
  #make(state) {
    return {
      state,
      match: state.match,
      dead: state.dead,
      next: /* @__PURE__ */ new Map()
    };
  }
  #intern(state) {
    const key = stateKey(state);
    const found = this.#states.get(key);
    if (found)
      return found;
    if (this.#size > DFA_BUDGET)
      this.#clear();
    const d = this.#make(state);
    this.#states.set(key, d);
    this.#size += key.length + 1;
    return d;
  }
  #clear() {
    this.#states.clear();
    this.#size = 0;
    this.#plain = void 0;
    this.#dotStart = void 0;
  }
  start(dotStart) {
    if (dotStart) {
      if (this.#dotStart)
        return this.#dotStart;
      const state2 = this.#dotSim.state();
      this.#dotSim.add(state2, this.#start, 0, true);
      return this.#dotStart = this.#make(this.#dotSim.done(state2));
    }
    if (this.#plain)
      return this.#plain;
    const state = this.#sim.state();
    this.#sim.add(state, this.#start, 0, true);
    return this.#plain = this.#intern(this.#sim.done(state));
  }
  // the next state, after a miss in `d.ascii`
  next(d, c) {
    const code = c.charCodeAt(0);
    const found = code < 128 ? void 0 : d.next.get(c);
    if (found)
      return found;
    const n = d === this.#dotStart ? this.#intern(this.#dotSim.step(d.state, c, 0, true)) : this.#intern(this.#sim.step(d.state, c, 1, true));
    if (code < 128) {
      if (!d.ascii) {
        d.ascii = new Array(128);
        this.#size += 128;
      }
      d.ascii[code] = n;
    } else {
      d.next.set(c, n);
    }
    this.#size++;
    return n;
  }
};
var linear = (start) => {
  const nodes = [];
  for (let n = start; n.t !== "match"; n = n.next) {
    if (n.t === "split" || n.t === "neg")
      return void 0;
    nodes.push(n);
  }
  return nodes;
};
var testLinear = (nodes, chars, start, end) => {
  let ni = 0;
  let ci = start;
  let starNi = -1;
  let starCi = 0;
  while (ci < end) {
    const n = nodes[ni];
    if (n?.t === "star") {
      starNi = ni++;
      starCi = ci;
      continue;
    }
    const c = chars[ci];
    if (n && (n.t === "any" || n.t === "lit" && litMatch(n, c) || n.t === "class" && n.re.test(c))) {
      ni++;
      ci++;
      continue;
    }
    if (starNi === -1)
      return false;
    ni = starNi + 1;
    ci = ++starCi;
  }
  while (nodes[ni]?.t === "star")
    ni++;
  return ni === nodes.length;
};
var lengths = (items) => {
  let min = 0;
  let max = 0;
  for (const it of items) {
    const [lo, hi] = itemLengths(it);
    min += lo;
    max += hi;
  }
  return [min, max];
};
var itemLengths = (it) => {
  if (it.t === "star")
    return [0, Infinity];
  if (it.t !== "ext")
    return [1, 1];
  if (it.type === "!")
    return [0, Infinity];
  const alts = it.alts.map(lengths);
  const min = Math.min(...alts.map((a) => a[0]));
  const max = Math.max(...alts.map((a) => a[1]));
  const loop = max === 0 ? 0 : Infinity;
  return it.type === "@" ? [min, max] : it.type === "?" ? [0, max] : it.type === "*" ? [0, loop] : [min, loop];
};
var hasAffix = (lits, chars, start) => {
  for (let j = 0; j < lits.length; j++) {
    if (!litMatch(lits[j], chars[start + j]))
      return false;
  }
  return true;
};
var slashOrSurrogate = /[/\ud800-\udfff]/;
var surrogate = /[\ud800-\udfff]/;
var codePoints = (s) => surrogate.test(s) ? [...s] : s;
var noSlash = (s) => {
  if (s.includes("/")) {
    throw new Error("can only match a single path portion, got: " + s);
  }
};
var Matcher = class {
  pattern;
  options;
  #start;
  // the number of node ids
  #size;
  #marks;
  // the Sim for strings that are only `.` or `..`
  #dotsSim;
  // the string to compare, if the pattern has no magic. With
  // `nocase:true`, the RegExp that folds case is made when it is
  // first used.
  #literal;
  #literalFold = false;
  #literalRe;
  // the nodes between the prefix and suffix, if the graph is a
  // single chain
  #linear;
  // the linear nodes are only `*` and `?`, so the length bounds and
  // the prefix and suffix decide the match
  #wild = false;
  // the least and most chars that a match can have
  #min = 0;
  #max = Infinity;
  // the literals that a match must start and end with. Each one
  // matches exactly one char, and they are distinct items in the
  // pattern, so a string that does not have them can not match.
  #prefix = [];
  #suffix = [];
  // the prefix and suffix as strings, if they do not fold case
  #prefixStr;
  #suffixStr;
  // there is a prefix or suffix to check
  #affix = false;
  #dfa;
  #form;
  constructor(pattern, options = {}) {
    if (pattern.includes("/")) {
      throw new Error("can only match a single path portion, got pattern: " + pattern);
    }
    this.pattern = pattern;
    this.options = options;
    const { nocase = false, noext = false, normalize: n } = options;
    this.#form = n === true ? "NFC" : n || void 0;
    const literal2 = /^[?*+@]\(\)$/.test(pattern);
    const toks = tokenize(pattern, nocase, noext || literal2, this.#form, options.rangeMark);
    let [items] = build(toks, pair(toks), 0, toks.length, true);
    if (this.#form)
      items = normalize(items, this.#form);
    const [start, size] = compile(items, nocase);
    this.#start = start;
    this.#size = size;
    if (items.every((it) => it.t === "lit")) {
      this.#literal = items.map((it) => it.ch).join("");
      this.#literalFold = nocase;
    } else {
      const lit2 = (it) => it.t !== "lit" ? void 0 : nocase ? { ch: it.ch, re: foldRe(it.ch) } : { ch: it.ch };
      for (const it of items) {
        const l = lit2(it);
        if (!l)
          break;
        this.#prefix.push(l);
      }
      for (let j = items.length - 1; j >= 0; j--) {
        const l = lit2(items[j]);
        if (!l)
          break;
        this.#suffix.unshift(l);
      }
      this.#affix = !!(this.#prefix.length || this.#suffix.length);
      if (!nocase) {
        this.#prefixStr = this.#prefix.map((l) => l.ch).join("");
        this.#suffixStr = this.#suffix.map((l) => l.ch).join("");
      }
      this.#linear = linear(this.#start)?.slice(this.#prefix.length, -this.#suffix.length || void 0);
      this.#wild = !!this.#linear?.every((n2) => n2.t === "star" || n2.t === "any");
      const [min, max] = lengths(items);
      this.#min = min;
      this.#max = max;
    }
  }
  test(s) {
    if (this.#form) {
      noSlash(s);
      return this.#test(s.normalize(this.#form));
    }
    if (slashOrSurrogate.test(s)) {
      noSlash(s);
      return this.#test(s, [...s]);
    }
    return this.#test(s, s);
  }
  /**
   * The same as {@link Matcher#test}, but the string is not checked
   * for `/` chars, so the result for a string that has one is not
   * defined. Only use it for a string that is known to be one path
   * portion, such as a part of a path that was split on `/`. It can
   * be faster, because some patterns do not need to look at each char
   * of the string.
   */
  testUnchecked(s) {
    return this.#test(this.#form ? s.normalize(this.#form) : s);
  }
  // Test a string that has no `/`. `chars` indexes it by code point.
  // If it is not given, it is only found if a step needs it.
  #test(s, chars) {
    if (this.#literal !== void 0) {
      return this.#literalFold ? (this.#literalRe ??= newFoldRe(this.#literal)).test(s) : s === this.#literal;
    }
    const min = this.#min;
    const max = this.#max;
    if (chars === void 0) {
      const most = s.length;
      const least = most + 1 >> 1;
      if (most < min || least > max)
        return false;
      if (least < min || most > max)
        chars = codePoints(s);
    }
    if (chars !== void 0 && (chars.length < min || chars.length > max)) {
      return false;
    }
    const prefix2 = this.#prefix.length;
    if (this.#affix) {
      if (this.#prefixStr !== void 0 && this.#suffixStr !== void 0) {
        if (!s.startsWith(this.#prefixStr) || !s.endsWith(this.#suffixStr)) {
          return false;
        }
      } else {
        chars ??= codePoints(s);
        const end = chars.length - this.#suffix.length;
        if (!hasAffix(this.#prefix, chars, 0) || !hasAffix(this.#suffix, chars, end)) {
          return false;
        }
      }
    }
    const dotStart = !this.options.dot && s.startsWith(".");
    if (this.#linear) {
      if (s === "." || s === "..")
        return false;
      if (dotStart && !prefix2)
        return false;
      if (this.#wild)
        return true;
      chars ??= codePoints(s);
      const end = chars.length - this.#suffix.length;
      return testLinear(this.#linear, chars, prefix2, end);
    }
    chars ??= codePoints(s);
    if (s === "." || s === "..") {
      this.#marks ??= marks(this.#size);
      const sim = this.#dotsSim ??= new Sim(true, false, this.#marks);
      const start = sim.state();
      sim.add(start, this.#start, 0, true);
      let state = sim.done(start);
      for (let i = 0; i < chars.length; i++) {
        state = sim.step(state, chars[i], i, true);
      }
      return state.match;
    }
    this.#marks ??= marks(this.#size);
    const dfa = this.#dfa ??= new Dfa(this.#start, this.#marks);
    let d = dfa.start(dotStart);
    const str = chars === s;
    for (let i = 0; i < chars.length; i++) {
      if (d.dead)
        return false;
      const code = str ? s.charCodeAt(i) : chars[i].charCodeAt(0);
      d = d.ascii?.[code] ?? dfa.next(d, chars[i]);
    }
    return d.match;
  }
  /** a readable listing of the state machine */
  toString() {
    return show(this.#start);
  }
};

// node_modules/.pnpm/minimatch@11.0.9/node_modules/minimatch/dist/esm/assert-valid-pattern.js
init_esm_shims();
var MAX_PATTERN_LENGTH = 1024 * 64;
var assertValidPattern = (pattern) => {
  if (typeof pattern !== "string") {
    throw new TypeError("invalid pattern");
  }
  if (pattern.length > MAX_PATTERN_LENGTH) {
    throw new TypeError("pattern is too long");
  }
};

// node_modules/.pnpm/minimatch@11.0.9/node_modules/minimatch/dist/esm/escape.js
init_esm_shims();
var escape = (s, { windowsPathsNoEscape = false, magicalBraces = false } = {}) => {
  const e = magicalBraces ? windowsPathsNoEscape ? s.replace(/[?*()[\]{}]/g, "[$&]") : s.replace(/[?*()[\]\\{}]/g, "\\$&") : windowsPathsNoEscape ? s.replace(/[?*()[\]]/g, "[$&]") : s.replace(/[?*()[\]\\]/g, "\\$&");
  const c = e.charAt(0);
  if (c === "#") {
    return (windowsPathsNoEscape ? "[#]" : "\\#") + e.slice(1);
  }
  if (c === "!") {
    return (windowsPathsNoEscape ? "@(!)" : "\\!") + e.slice(1);
  }
  return e;
};

// node_modules/.pnpm/minimatch@11.0.9/node_modules/minimatch/dist/esm/unescape.js
init_esm_shims();
var unescape = (s, { windowsPathsNoEscape = false, magicalBraces = true } = {}) => {
  if (windowsPathsNoEscape && s.startsWith("@(!)")) {
    return "!" + unescape(s.slice(4), { windowsPathsNoEscape, magicalBraces });
  }
  if (magicalBraces) {
    return windowsPathsNoEscape ? s.replace(/\[([^/\\])\]/g, "$1") : s.replace(/((?!\\).|^)\[([^/\\])\]/g, "$1$2").replace(/\\([^/])/g, "$1");
  }
  return windowsPathsNoEscape ? s.replace(/\[([^/\\{}])\]/g, "$1") : s.replace(/((?!\\).|^)\[([^/\\{}])\]/g, "$1$2").replace(/\\([^/{}])/g, "$1");
};

// node_modules/.pnpm/minimatch@11.0.9/node_modules/minimatch/dist/esm/index.js
var DEFAULT_BRACE_EXPAND_MAX = 1e5;
var DEFAULT_GLOB_STAR_RECURSION_MAX = 200;
var AWE_KEY = "allowWindowsEscape";
var minimatch = (p, pattern, options) => {
  assertValidPattern(pattern);
  if (!options?.nocomment && pattern.charAt(0) === "#") {
    return false;
  }
  return cachedMinimatch(pattern, options).match(p);
};
var cache = /* @__PURE__ */ new Map();
var oldCache = /* @__PURE__ */ new Map();
var cacheSize = 0;
var cacheTotalWeight = 0;
var cacheMax = 256;
var cacheMaxWeight = 1 << 15;
var cacheMaxEntryWeight = 1 << 12;
var cacheWeight = (mm) => {
  let w = mm.pattern.length;
  for (const s of mm.globSet) {
    w += s.length + 1;
    if (w > cacheMaxEntryWeight)
      break;
  }
  return w;
};
var tri = (v) => v === void 0 ? 0 : v ? 2 : 1;
var booleanWeights = new Map(Object.keys({
  nobrace: 0,
  nocomment: 0,
  nonegate: 0,
  noglobstar: 0,
  noext: 0,
  nonull: 0,
  partial: 0,
  dot: 0,
  nocase: 0,
  nocaseMagicOnly: 0,
  magicalBraces: 0,
  matchBase: 0,
  flipNegate: 0,
  preserveMultipleSlashes: 0,
  windowsNoMagicRoot: 0
}).map((k, i) => [k, 24 * 3 ** i]));
var optionsKey = (o) => {
  let n = 0;
  let wpe = false;
  for (const k in o) {
    const v = o[k];
    switch (k) {
      // the same test as the Minimatch constructor
      case "windowsPathsNoEscape":
        if (v)
          wpe = true;
        break;
      case AWE_KEY:
        if (v === false)
          wpe = true;
        break;
      case "platform": {
        const p = v || defaultPlatform;
        if (p === defaultPlatform)
          break;
        if (p === "darwin")
          n += 3;
        else if (p === "win32")
          n += 6;
        else if (p === "linux")
          n += 9;
        else
          return JSON.stringify(o);
        break;
      }
      case "optimizationLevel":
        if (v === void 0)
          break;
        n += v >= 2 ? 1 : v >= 1 ? 0 : 2;
        break;
      case "braceExpandMax":
        if (v !== void 0 && v !== DEFAULT_BRACE_EXPAND_MAX) {
          return JSON.stringify(o);
        }
        break;
      case "maxGlobstarRecursion":
        if (v !== void 0 && v !== DEFAULT_GLOB_STAR_RECURSION_MAX) {
          return JSON.stringify(o);
        }
        break;
      case "normalize":
        if (v !== void 0)
          return JSON.stringify(o);
        break;
      default:
        n += (booleanWeights.get(k) ?? 0) * tri(v);
    }
  }
  return wpe ? n + 12 : n;
};
var copyOptions = (o) => {
  const copy = {};
  for (const k in o)
    copy[k] = o[k];
  return copy;
};
var cachedMinimatch = (pattern, options) => {
  const key = options ? optionsKey(options) : 0;
  let mm = cache.get(key)?.get(pattern);
  if (mm)
    return mm;
  mm = oldCache.get(key)?.get(pattern) ?? new Minimatch(pattern, copyOptions(options));
  const weight = cacheWeight(mm);
  if (weight > cacheMaxEntryWeight)
    return mm;
  if (cacheSize >= cacheMax || cacheTotalWeight + weight > cacheMaxWeight) {
    oldCache = cache;
    cache = /* @__PURE__ */ new Map();
    cacheSize = 0;
    cacheTotalWeight = 0;
  }
  let byPattern = cache.get(key);
  if (!byPattern)
    cache.set(key, byPattern = /* @__PURE__ */ new Map());
  byPattern.set(pattern, mm);
  cacheSize++;
  cacheTotalWeight += weight;
  return mm;
};
var defaultPlatform = typeof process === "object" && process ? process.env?.__MINIMATCH_TESTING_PLATFORM__ || process.platform : "posix";
var path = {
  win32: { sep: "\\" },
  posix: { sep: "/" }
};
var sep = defaultPlatform === "win32" ? path.win32.sep : path.posix.sep;
minimatch.sep = sep;
var GLOBSTAR = /* @__PURE__ */ Symbol("globstar **");
minimatch.GLOBSTAR = GLOBSTAR;
var filter = (pattern, options) => {
  let mm;
  return (p) => (mm ??= cachedMinimatch(pattern, options)).match(p);
};
minimatch.filter = filter;
var ext = (a, b = {}) => Object.assign({}, a, b);
var defaults = (def) => {
  if (!def || typeof def !== "object" || !Object.keys(def).length) {
    return minimatch;
  }
  const orig = minimatch;
  const m = (p, pattern, options = {}) => orig(p, pattern, ext(def, options));
  return Object.assign(m, {
    Minimatch: class Minimatch extends orig.Minimatch {
      constructor(pattern, options = {}) {
        super(pattern, ext(def, options));
      }
      static defaults(options) {
        return orig.defaults(ext(def, options)).Minimatch;
      }
    },
    unescape: (s, options = {}) => orig.unescape(s, ext(def, options)),
    escape: (s, options = {}) => orig.escape(s, ext(def, options)),
    filter: (pattern, options = {}) => orig.filter(pattern, ext(def, options)),
    defaults: (options) => orig.defaults(ext(def, options)),
    braceExpand: (pattern, options = {}) => orig.braceExpand(pattern, ext(def, options)),
    match: (list, pattern, options = {}) => orig.match(list, pattern, ext(def, options)),
    sep: orig.sep,
    GLOBSTAR
  });
};
minimatch.defaults = defaults;
var braceExpand = (pattern, options = {}) => {
  assertValidPattern(pattern);
  if (options.nobrace || !/\{(?:(?!\{).)*\}/.test(pattern)) {
    return [pattern];
  }
  let p = pattern.replace(/\\\\/g, "\\\\\\\\");
  if (options.windowsPathsNoEscape || options[AWE_KEY] === false) {
    p = p.replace(/\[([{}])\]/g, "[\\$1]");
  }
  return expand(p, { max: options.braceExpandMax });
};
minimatch.braceExpand = braceExpand;
var RANGE_MIN = 100;
var rangeRe = /(?<![\\$])\{(-?\d+)\.\.(-?\d+)\}/g;
var inRepeatOrNegExt = (portion, mark) => {
  const stack = [];
  for (let i = 0; i < portion.length; i++) {
    const c = portion.charAt(i);
    if (c === "\\") {
      i++;
    } else if (c === mark) {
      if (stack.some((t) => t !== "@" && t !== "?"))
        return true;
    } else if (portion.charAt(i + 1) === "(" && "!?+*@".includes(c)) {
      stack.push(c);
      i++;
    } else if (c === ")") {
      stack.pop();
    }
  }
  return false;
};
var match = (list, pattern, options = {}) => {
  const mm = new Minimatch(pattern, options);
  list = list.filter((f) => mm.match(f));
  if (mm.options.nonull && !list.length) {
    list.push(pattern);
  }
  return list;
};
minimatch.match = match;
var globMagic = /[?*]|[+@!]\(.*?\)|\[|\]/;
var classEnd = (pattern, start) => {
  let i = start + 1;
  if (pattern.charAt(i) === "!" || pattern.charAt(i) === "^")
    i++;
  let sawStart = false;
  for (; i < pattern.length; i++) {
    const c = pattern.charAt(i);
    if (c === "]" && sawStart)
      return i;
    sawStart = true;
    if (c === "\\")
      i++;
  }
  return -1;
};
var literal = (pattern, noext) => {
  if (!noext && (pattern === "+()" || pattern === "@()"))
    return pattern;
  let lit2 = "";
  for (let i = 0; i < pattern.length; i++) {
    const c = pattern.charAt(i);
    if (c === "\\") {
      lit2 += pattern.charAt(++i) || c;
    } else if (c === "*" || c === "?") {
      return void 0;
    } else if (c === "[") {
      const close = classEnd(pattern, i);
      if (close === -1) {
        lit2 += c;
        continue;
      }
      let body = pattern.slice(i + 1, close);
      if (body.startsWith("\\"))
        body = body.slice(1);
      if ([...body].length !== 1 || "!^".includes(pattern.charAt(i + 1))) {
        return void 0;
      }
      lit2 += body;
      i = close;
    } else if (!noext && "+@!".includes(c) && pattern.charAt(i + 1) === "(" && pattern.includes(")", i + 2)) {
      return void 0;
    } else {
      lit2 += c;
    }
  }
  return lit2;
};
var MAX_EXTGLOBS = 256;
var extglobCount = (pattern) => {
  let n = 0;
  for (let i = 0; i < pattern.length - 1; i++) {
    const c = pattern.charAt(i);
    if (c === "\\") {
      i++;
    } else if ("+@!?*".includes(c) && pattern.charAt(i + 1) === "(") {
      n++;
      i++;
    }
  }
  return n;
};
var assertValidExtglobs = (pattern) => {
  if (extglobCount(pattern) > MAX_EXTGLOBS) {
    throw new TypeError("pattern has too many extglobs");
  }
};
var extSafe = (pattern) => {
  if (/^[?*+@]\(\)$/.test(pattern) || pattern.includes("[:"))
    return false;
  let depth = 0;
  for (let i = 0; i < pattern.length; i++) {
    const c = pattern.charAt(i);
    if (c === "\\") {
      if (++i === pattern.length)
        return false;
    } else if (c === "[") {
      const close = classEnd(pattern, i);
      if (close !== -1)
        i = close;
    } else if ("+@!?*".includes(c) && pattern.charAt(i + 1) === "(") {
      depth++;
      i++;
    } else if (c === ")") {
      if (!depth--)
        return false;
    } else if (c === "|" && !depth) {
      return false;
    }
  }
  return !depth;
};
var lastSplit;
var lastChecked;
var portionMatch = (p, f) => typeof p === "string" ? f === p : f !== "" && p.testUnchecked(f);
var endIndex = (p, last, lastStart, prev, prevStart) => portionMatch(p, last) ? lastStart : prev !== void 0 && portionMatch(p, prev) ? prevStart : -1;
var isDots = (p) => p === "." || p === "..";
var isDrive = (p) => typeof p === "string" && /^[a-z]:$/i.test(p);
var isLongUNC = (p) => typeof p === "string" && /^unc$/i.test(p);
var uncHost = (p) => {
  if (p[0] !== "" || p[1] !== "")
    return -1;
  const h = p[2] !== "?" ? 2 : isLongUNC(p[3]) ? 4 : -1;
  const host = p[h];
  const share = p[h + 1];
  return h !== -1 && host !== void 0 && host !== "" && host !== GLOBSTAR && share !== void 0 && share !== "" && share !== GLOBSTAR ? h : -1;
};
var walkable = (p, dot) => !isDots(p) && (dot || !p.startsWith("."));
var dotPortion = (f, start, end, dot, sep2) => {
  for (let k = start; k < end; ) {
    if (f.charCodeAt(k) === 46) {
      if (!dot)
        return true;
      const n = f.charCodeAt(k + 1) === 46 ? k + 2 : k + 1;
      if (n >= end || isSep(f.charCodeAt(n), sep2))
        return true;
    }
    const s = nextSep(f, k, sep2);
    if (s === -1)
      return false;
    k = s + 1;
    while (k < end && isSep(f.charCodeAt(k), sep2))
      k++;
  }
  return false;
};
var isSep = (c, sep2) => sep2 === "/" ? c === 47 : sep2 === "\\" ? c === 92 : c === 47 || c === 92;
var nextSep = (f, from, sep2) => {
  if (sep2 !== "both")
    return f.indexOf(sep2, from);
  const s = f.indexOf("/", from);
  const b = f.indexOf("\\", from);
  return s === -1 ? b : b === -1 ? s : Math.min(s, b);
};
var lastSep = (f, from, sep2) => sep2 !== "both" ? f.lastIndexOf(sep2, from) : Math.max(f.lastIndexOf("/", from), f.lastIndexOf("\\", from));
var PENDING = {};
var Minimatch = class {
  options;
  set;
  pattern;
  windowsPathsNoEscape;
  nonegate;
  negate;
  comment;
  empty;
  preserveMultipleSlashes;
  partial;
  globSet;
  globParts;
  nocase;
  isWindows;
  platform;
  windowsNoMagicRoot;
  maxGlobstarRecursion;
  // the path can be checked against the last portion, and the string
  // portions, of each row before it is split. See #canMatch.
  #endCheck;
  #literalCheck;
  // level 2 resolves `.` and `..` portions in the path
  #level2;
  // the unicode normalization form, if any
  #form;
  // the string portions of each row in the set
  #literals = [];
  // the rows that #canMatch can match without splitting the path
  #shapes = [];
  // the rows whose last portion can be checked against the path's
  #endRows = [];
  // brace expansion can make the same portion in many rows, so they
  // share one Matcher, and the states that it caches
  #matchers = /* @__PURE__ */ new Map();
  // parse() returns PENDING in place of a Matcher
  #pending = false;
  // the char that marks numeric ranges in globSet, if any
  #rangeMark;
  // the GlobstarParts of each pattern row, by start index and partial
  #globstarParts = /* @__PURE__ */ new WeakMap();
  constructor(pattern, options = {}) {
    assertValidPattern(pattern);
    options = options || {};
    this.options = options;
    this.maxGlobstarRecursion = options.maxGlobstarRecursion ?? DEFAULT_GLOB_STAR_RECURSION_MAX;
    this.pattern = pattern;
    this.platform = options.platform || defaultPlatform;
    this.isWindows = this.platform === "win32";
    this.windowsPathsNoEscape = !!options.windowsPathsNoEscape || options[AWE_KEY] === false;
    if (this.windowsPathsNoEscape) {
      this.pattern = this.pattern.replace(/\\/g, "/");
    }
    this.preserveMultipleSlashes = !!options.preserveMultipleSlashes;
    this.negate = false;
    this.nonegate = !!options.nonegate;
    this.comment = false;
    this.empty = false;
    this.partial = !!options.partial;
    this.nocase = !!this.options.nocase;
    this.windowsNoMagicRoot = options.windowsNoMagicRoot !== void 0 ? options.windowsNoMagicRoot : !!(this.isWindows && this.nocase);
    this.globSet = [];
    this.globParts = [];
    this.set = [];
    this.#endCheck = !this.preserveMultipleSlashes;
    this.#level2 = (options.optimizationLevel ?? 1) >= 2;
    const n = options.normalize;
    this.#form = n === true ? "NFC" : n || void 0;
    this.make();
    const drives = this.set.map((row) => this.#rootIndex(row));
    this.#endRows = this.set.map((row, r) => this.#endCheck && row.length - 1 > drives[r]);
    this.#literals = this.set.map((row, r) => {
      const end = this.#endRows[r] ? row.length - 1 : row.length;
      const lits = row.slice(drives[r] + 1, end).filter((p) => typeof p === "string" && !!p);
      return [...new Set(lits)];
    });
    this.#literalCheck = this.#literals.some((l) => l.length);
    this.#shapes = this.set.map((row, r) => {
      const [p0, p1, p2] = row;
      if (this.#endRows[r] && row.length === 2) {
        if (p0 === GLOBSTAR && p1 !== GLOBSTAR)
          return "tail";
      }
      if (this.#endRows[r] && options.matchBase && row.length === 1 && p0 !== GLOBSTAR && p0 !== "") {
        return "base";
      }
      if (!this.#endCheck || drives[r] !== -1)
        return void 0;
      if (row.length === 3 && p0 === GLOBSTAR && p2 === GLOBSTAR && p1 !== GLOBSTAR && p1 !== "" && // the portion between is only matched below this limit
      this.maxGlobstarRecursion > 0) {
        return "mid";
      }
      if (row.length === 2 && p1 === GLOBSTAR && p0 !== GLOBSTAR && p0 !== "") {
        return "head";
      }
      return void 0;
    });
  }
  // a string portion of a pattern, normalized if the option is set
  #norm(p) {
    return this.#form ? p.normalize(this.#form) : p;
  }
  // On Windows, the index of the last root portion of a row, as
  // #matchRow finds it: 0 for `c:/...`, 3 for `//?/c:/...` and
  // `//host/share/...`, and 5 for `//?/UNC/host/share/...`. Otherwise
  // -1.
  #rootIndex(row) {
    if (!this.isWindows)
      return -1;
    if (isDrive(row[0]))
      return 0;
    const uncDrive = row[0] === "" && row[1] === "" && row[2] === "?" && isDrive(row[3]);
    if (uncDrive)
      return 3;
    const h = uncHost(row);
    return h === -1 ? -1 : h + 1;
  }
  hasMagic() {
    if (this.options.magicalBraces && this.set.length > 1) {
      return true;
    }
    for (const pattern of this.set) {
      for (const part of pattern) {
        if (typeof part !== "string")
          return true;
      }
    }
    return false;
  }
  make() {
    const pattern = this.pattern;
    const options = this.options;
    if (!options.nocomment && pattern.charAt(0) === "#") {
      this.comment = true;
      return;
    }
    if (!pattern) {
      this.empty = true;
      return;
    }
    this.parseNegate();
    this.globSet = [...new Set(this.#expandBraces())];
    const rawGlobParts = this.globSet.map((s) => this.#slashSplit(s));
    this.globParts = this.preprocess(rawGlobParts);
    this.#pending = true;
    let set = this.globParts.map((s, _, __) => {
      if (this.isWindows && this.windowsNoMagicRoot) {
        const n = s[2] === "?" && isLongUNC(s[3]) ? 6 : 4;
        const isUNC = s[0] === "" && s[1] === "" && (s[2] === "?" || !globMagic.test(s[2])) && s.slice(3, n).every((p) => !globMagic.test(p));
        const isDrive2 = /^[a-z]:/i.test(s[0]);
        if (isUNC) {
          return [
            ...s.slice(0, n).map((p) => this.#norm(p)),
            ...s.slice(n).map((ss) => this.parse(ss))
          ];
        } else if (isDrive2) {
          return [
            this.#norm(s[0]),
            ...s.slice(1).map((ss) => this.parse(ss))
          ];
        }
      }
      return s.map((ss) => this.parse(ss));
    });
    this.set = set.filter((s) => s.indexOf(false) === -1);
    if (this.isWindows) {
      for (let i = 0; i < this.set.length; i++) {
        const p = this.set[i];
        if (p[0] === "" && p[1] === "" && this.globParts[i][2] === "?" && (isDrive(p[3]) || isLongUNC(this.globParts[i][3]))) {
          if (isLongUNC(this.globParts[i][3]))
            p[3] = "UNC";
          p[2] = "?";
        }
      }
    }
    if (!options.noext)
      this.mergeRows();
    this.#pending = false;
    this.set.forEach((row, i) => {
      for (let k = 0; k < row.length; k++) {
        if (row[k] === PENDING) {
          row[k] = this.parse(this.globParts[i][k]);
        }
      }
    });
  }
  // Merge rows that only differ in one portion, where each of them
  // is a Matcher, into one row that matches any of them with
  // `@(a|b|...)`. Then a path is only walked once for all of them,
  // for example with `**/*.{js,ts}`.
  mergeRows() {
    let merged = true;
    while (merged) {
      merged = false;
      if (this.set.length < 2)
        return;
      let keys = this.#mergeKeys();
      const len = Math.max(0, ...this.set.map((r) => r.length));
      for (let k = 0; k < len; k++) {
        const groups = /* @__PURE__ */ new Map();
        const R = this.set.length + 1;
        this.set.forEach((row, i) => {
          if (!(row[k] instanceof Matcher || row[k] === PENDING) || !extSafe(this.globParts[i][k])) {
            return;
          }
          const { pre, suf } = keys[i];
          const key = pre[k] * R + suf[k + 1];
          const g = groups.get(key);
          if (g)
            g.push(i);
          else
            groups.set(key, [i]);
        });
        const drop = /* @__PURE__ */ new Set();
        for (const g of groups.values()) {
          if (g.length < 2)
            continue;
          const [first, ...rest] = g;
          const alts = g.map((i) => this.globParts[i][k]);
          const glob = `@(${alts.join("|")})`;
          if (extglobCount(glob) > MAX_EXTGLOBS)
            continue;
          this.globParts[first][k] = glob;
          this.set[first][k] = this.parse(glob);
          for (const i of rest)
            drop.add(i);
        }
        if (drop.size) {
          merged = true;
          this.set = this.set.filter((_, i) => !drop.has(i));
          this.globParts = this.globParts.filter((_, i) => !drop.has(i));
          if (this.set.length < 2)
            return;
          keys = this.#mergeKeys();
        }
      }
    }
  }
  // For each row, number ids for its prefixes and suffixes, such that
  // pre[k] identifies parts[0..k) and suf[k] identifies parts[k..n).
  // Two rows are the same other than at portion k exactly when they
  // have the same pre[k] and suf[k + 1]. This is linear in the size of
  // the rows, where joining the whole row for every k was quadratic.
  #mergeKeys() {
    const partIds = /* @__PURE__ */ new Map();
    const ids = this.globParts.map((parts) => parts.map((s) => {
      let id = partIds.get(s);
      if (id === void 0)
        partIds.set(s, id = partIds.size);
      return id;
    }));
    const P = partIds.size;
    const len = Math.max(0, ...ids.map((r) => r.length));
    const keys = ids.map((r) => ({
      pre: [0],
      suf: new Array(r.length + 1).fill(0)
    }));
    for (let k = 0; k < len; k++) {
      const m = /* @__PURE__ */ new Map();
      ids.forEach((r, i) => {
        if (k >= r.length)
          return;
        const { pre } = keys[i];
        const key = pre[k] * P + r[k];
        let id = m.get(key);
        if (id === void 0)
          m.set(key, id = m.size + 1);
        pre.push(id);
      });
    }
    for (let k = len - 1; k >= 0; k--) {
      const m = /* @__PURE__ */ new Map();
      ids.forEach((r, i) => {
        if (k >= r.length)
          return;
        const { suf } = keys[i];
        const key = suf[k + 1] * P + r[k];
        let id = m.get(key);
        if (id === void 0)
          m.set(key, id = m.size + 1);
        suf[k] = id;
      });
    }
    return keys;
  }
  // various transforms to equivalent pattern sets that are
  // faster to process in a filesystem walk.  The goal is to
  // eliminate what we can, and push all ** patterns as far
  // to the right as possible, even if it increases the number
  // of patterns that we have to process.
  preprocess(globParts) {
    if (this.options.noglobstar) {
      for (const partset of globParts) {
        for (let j = 0; j < partset.length; j++) {
          if (partset[j] === "**") {
            partset[j] = "*";
          }
        }
      }
    }
    const { optimizationLevel = 1 } = this.options;
    if (optimizationLevel >= 2) {
      globParts = this.firstPhasePreProcess(globParts);
      globParts = this.secondPhasePreProcess(globParts);
    } else if (optimizationLevel >= 1) {
      globParts = this.levelOneOptimize(globParts);
    } else {
      globParts = this.adjascentGlobstarOptimize(globParts);
    }
    return globParts;
  }
  // just get rid of adjascent ** portions
  adjascentGlobstarOptimize(globParts) {
    return globParts.map((parts) => {
      let gs = -1;
      while (-1 !== (gs = parts.indexOf("**", gs + 1))) {
        let i = gs;
        while (parts[i + 1] === "**") {
          i++;
        }
        if (i !== gs) {
          parts.splice(gs, i - gs);
        }
      }
      return parts;
    });
  }
  // get rid of adjascent ** and resolve .. portions
  levelOneOptimize(globParts) {
    return globParts.map((parts) => {
      const root = this.#rootIndex(parts) + 1;
      parts = parts.reduce((set, part) => {
        const prev = set[set.length - 1];
        if (part === "**" && prev === "**") {
          return set;
        }
        if (part === "..") {
          if (set.length > root && prev && prev !== ".." && prev !== "." && prev !== "**") {
            set.pop();
            return set;
          }
        }
        set.push(part);
        return set;
      }, []);
      return parts.length === 0 ? [""] : parts;
    });
  }
  // Check the path against each row before it is split. 'no' if no
  // row can match, so it does not need to be split. 'yes' if a row of
  // `**` and one more portion matches. 'maybe' if it must be split to
  // know. None of this applies with partial, where the path can end
  // before the row does.
  //
  // On Windows, `\` is a separator in the path too, and the portions of
  // a row up to its drive letter or UNC share are not checked (see
  // #rootIndex).
  //
  // Each string portion of a row must be a portion of the path, so the
  // path must contain it. Level 2 can only take portions out of the
  // path, so this is still true then.
  //
  // The last portion of a row must match the last portion of the path,
  // or the one before a trailing `/` (as a/* and a/**/* match a/b/).
  // This does not apply to rows that end in **, rows that end in a
  // root, or preserveMultipleSlashes (which can leave more
  // than one '' at the end). At level 2, it does not apply if that
  // portion is `.` or `..`, which can be
  // resolved away. Level 2 only takes other portions out of the
  // middle of the path.
  //
  // A row of `**/x` then matches if the ** can walk the portions
  // before the one that x matches, the same as #matchGlobstar. At
  // level 2, this is only known if none of them are `.` or `..`, so
  // that the path does not change when it is resolved.
  #canMatch(f) {
    const sep2 = !this.isWindows || !f.includes("\\") ? "/" : f.includes("/") ? "both" : "\\";
    let ends = this.#endCheck ? 0 : -1;
    let last = "";
    let lastStart = 0;
    let prev;
    let prevStart = 0;
    const dot = !!this.options.dot;
    ROWS: for (let r = 0; r < this.set.length; r++) {
      const row = this.set[r];
      const p = row[row.length - 1];
      let end = ends !== -1 && this.#endRows[r] && p !== GLOBSTAR;
      if (end && ends === 0) {
        const i = lastSep(f, f.length, sep2);
        lastStart = i + 1;
        last = f.slice(lastStart);
        if (last === "" && i >= 0) {
          let j = i;
          while (j > 0 && isSep(f.charCodeAt(j - 1), sep2))
            j--;
          prevStart = j === 0 ? 0 : lastSep(f, j - 1, sep2) + 1;
          prev = f.slice(prevStart, j);
        }
        const resolves = this.#level2 && (isDots(last) || last === "" && prev !== void 0 && isDots(prev));
        ends = resolves ? -1 : 1;
        end = !resolves;
      }
      let tailStart = -1;
      if (end && typeof p === "string") {
        tailStart = endIndex(p, last, lastStart, prev, prevStart);
        if (tailStart === -1)
          continue;
      }
      if (this.#literalCheck) {
        for (const l of this.#literals[r]) {
          if (!f.includes(l))
            continue ROWS;
        }
      }
      if (end && typeof p === "object") {
        tailStart = endIndex(p, last, lastStart, prev, prevStart);
        if (tailStart === -1)
          continue;
      }
      const shape = this.#shapes[r];
      if (shape === "base" && end)
        return "yes";
      if (shape === "tail" && end) {
        if (this.#level2 && dotPortion(f, 0, tailStart, true, sep2)) {
          return "maybe";
        }
        if (!dotPortion(f, 0, tailStart, dot, sep2))
          return "yes";
        continue;
      }
      if (shape === "mid" || shape === "head") {
        const m = this.#walk(f, row, shape === "head", dot, sep2);
        if (m !== "no")
          return m;
        continue;
      }
      return "maybe";
    }
    return "no";
  }
  // Match a row of a known shape against the split path, the same as
  // #matchGlobstar and #matchGlobStarBodySections do. None of these
  // rows have a drive letter, so they start at the first portion.
  #matchShape(file, row, shape) {
    const dot = !!this.options.dot;
    const n = file.length;
    if (shape === "head") {
      if (n < 2 || !portionMatch(row[0], file[0])) {
        return false;
      }
      for (let i = 1; i < n; i++)
        if (!walkable(file[i], dot))
          return false;
      return true;
    }
    const x = row[1];
    if (shape === "tail") {
      let t = n - 1;
      if (!portionMatch(x, file[t])) {
        if (file[t] !== "" || n === 1 || !portionMatch(x, file[--t])) {
          return false;
        }
      }
      for (let i = 0; i < t; i++)
        if (!walkable(file[i], dot))
          return false;
      return true;
    }
    for (let k = 0; k < n; k++) {
      if (portionMatch(x, file[k]) && k + 1 < n) {
        let i = k + 1;
        while (i < n && walkable(file[i], dot))
          i++;
        if (i === n)
          return true;
      }
      if (!walkable(file[k], dot))
        return false;
    }
    return false;
  }
  // Match a row of `**/x/**` or `x/**` against the path, the same as
  // #matchGlobstar and #matchGlobStarBodySections do once it is split.
  // x must match a portion (the first one, for `x/**`), the ** before
  // it must be able to walk the portions before that one, and there
  // must be a portion after it, which the ** after it can walk. At
  // level 2, this is only known if no portion is `.` or `..`.
  #walk(f, row, head, dot, sep2) {
    if (this.#level2 && dotPortion(f, 0, f.length, true, sep2))
      return "maybe";
    const x = row[head ? 0 : 1];
    let s = 0;
    for (let e = nextSep(f, s, sep2); e !== -1; e = nextSep(f, s, sep2)) {
      let next = e + 1;
      while (next < f.length && isSep(f.charCodeAt(next), sep2))
        next++;
      const hit = typeof x === "string" ? e - s === x.length && f.startsWith(x, s) : e > s && x.testUnchecked(f.slice(s, e));
      if (hit && !dotPortion(f, next, f.length, dot, sep2))
        return "yes";
      if (head || dotPortion(f, s, next, dot, sep2))
        return "no";
      s = next;
    }
    return "no";
  }
  // the last split, if it was the same path with the same split
  // settings
  #cachedSplit(f) {
    const last = lastSplit;
    return last?.f === f && last.isWindows === this.isWindows && last.preserveMultipleSlashes === this.preserveMultipleSlashes && last.normalize === this.#form ? last : void 0;
  }
  // split a path for match(), and keep the parts for the next call
  #split(f) {
    const { isWindows, preserveMultipleSlashes } = this;
    let parts = this.#slashSplit(isWindows ? f.split("\\").join("/") : f);
    const normalize2 = this.#form;
    if (normalize2)
      parts = parts.map((p) => p.normalize(normalize2));
    lastSplit = {
      f,
      isWindows,
      preserveMultipleSlashes,
      normalize: normalize2,
      parts
    };
    return lastSplit;
  }
  // resolve `.` and `..` portions of a path, for level 2
  #levelTwoFileOptimize(file) {
    const parts = [...file];
    let didSomething = false;
    do {
      didSomething = false;
      if (!this.preserveMultipleSlashes) {
        for (let i = 1; i < parts.length - 1; i++) {
          const p = parts[i];
          if (i === 1 && p === "" && parts[0] === "")
            continue;
          if (p === "." || p === "") {
            didSomething = true;
            parts.splice(i, 1);
            i--;
          }
        }
        if (parts[0] === "." && parts.length === 2 && (parts[1] === "." || parts[1] === "")) {
          didSomething = true;
          parts.pop();
        }
      }
      const root = this.#rootIndex(parts) + 1;
      let dd = root;
      while (-1 !== (dd = parts.indexOf("..", dd + 1))) {
        const p = parts[dd - 1];
        if (p && p !== "." && p !== ".." && p !== "**") {
          didSomething = true;
          parts.splice(dd - 1, 2);
          dd = Math.max(dd - 2, root);
        }
      }
    } while (didSomething);
    return parts.length === 0 ? [""] : parts;
  }
  // First phase: single-pattern processing
  // <pre> is 1 or more portions
  // <rest> is 1 or more portions
  // <p> is any portion other than ., .., '', or **
  // <e> is . or ''
  //
  // **/.. is *brutal* for filesystem walking performance, because
  // it effectively resets the recursive walk each time it occurs,
  // and ** cannot be reduced out by a .. pattern part like a regexp
  // or most strings (other than .., ., and '') can be.
  //
  // <pre>/**/../<p>/<p>/<rest> -> {<pre>/../<p>/<p>/<rest>,<pre>/**/<p>/<p>/<rest>}
  // <pre>/<e>/<rest> -> <pre>/<rest>
  // <pre>/<p>/../<rest> -> <pre>/<rest>
  // **/**/<rest> -> **/<rest>
  //
  // **/*/<rest> -> */**/<rest> <== not valid because ** doesn't follow
  // this WOULD be allowed if ** did follow symlinks, or * didn't
  firstPhasePreProcess(globParts) {
    const { braceExpandMax = DEFAULT_BRACE_EXPAND_MAX } = this.options;
    let splitCells = 0;
    const maxSplitCells = 1e6;
    let didSomething = false;
    do {
      didSomething = false;
      for (let parts of globParts) {
        let gs = -1;
        while (-1 !== (gs = parts.indexOf("**", gs + 1))) {
          let gss = gs;
          while (parts[gss + 1] === "**") {
            gss++;
          }
          if (gss > gs) {
            parts.splice(gs + 1, gss - gs);
          }
          let next = parts[gs + 1];
          const p = parts[gs + 2];
          const p2 = parts[gs + 3];
          if (next !== "..")
            continue;
          if (!p || p === "." || p === ".." || !p2 || p2 === "." || p2 === "..") {
            continue;
          }
          const addedCells = parts.length - 1;
          if (globParts.length >= braceExpandMax || splitCells + addedCells > maxSplitCells) {
            throw new RangeError(`optimizationLevel 2: too many patterns from '**/..'`);
          }
          didSomething = true;
          parts.splice(gs, 1);
          const other = parts.slice(0);
          other[gs] = "**";
          splitCells += addedCells;
          globParts.push(other);
          gs--;
        }
        if (!this.preserveMultipleSlashes) {
          for (let i = 1; i < parts.length - 1; i++) {
            const p = parts[i];
            if (i === 1 && p === "" && parts[0] === "")
              continue;
            if (p === "." || p === "") {
              didSomething = true;
              parts.splice(i, 1);
              i--;
            }
          }
          if (parts[0] === "." && parts.length === 2 && (parts[1] === "." || parts[1] === "")) {
            didSomething = true;
            parts.pop();
          }
        }
        const root = this.#rootIndex(parts) + 1;
        let dd = root;
        while (-1 !== (dd = parts.indexOf("..", dd + 1))) {
          const p = parts[dd - 1];
          if (p && p !== "." && p !== ".." && p !== "**") {
            didSomething = true;
            const needDot = dd === 1 && parts[dd + 1] === "**";
            const splin = needDot ? ["."] : [];
            parts.splice(dd - 1, 2, ...splin);
            if (parts.length === 0)
              parts.push("");
            dd = Math.max(dd - 2, root);
          }
        }
      }
    } while (didSomething);
    return globParts;
  }
  // second phase: multi-pattern dedupes
  // {<pre>/<rest>,<pre>/<rest>} -> <pre>/<rest>
  // {<pre>/*/<rest>,<pre>/<p>/<rest>} -> <pre>/*/<rest>
  secondPhasePreProcess(globParts) {
    const keys = /* @__PURE__ */ new Set();
    const rows = globParts.filter((parts) => {
      const key = parts.join("/");
      if (keys.has(key))
        return false;
      keys.add(key);
      return true;
    });
    const stars = /* @__PURE__ */ new Map();
    for (const parts of rows) {
      const s = [];
      for (let i = 0; i < parts.length; i++) {
        if (parts[i] === "*")
          s.push(i);
      }
      if (s.length)
        stars.set(s.join(","), s);
    }
    if (!stars.size || rows.length * stars.size > 1e5)
      return rows;
    const { dot } = this.options;
    return rows.filter((parts) => {
      for (const s of stars.values()) {
        if (s[s.length - 1] >= parts.length)
          continue;
        const c = [...parts];
        let ok = true;
        let changed = false;
        for (const i of s) {
          const p = parts[i];
          if (p === "*")
            continue;
          if (!p || p === "**" || !dot && p.startsWith(".")) {
            ok = false;
            break;
          }
          c[i] = "*";
          changed = true;
        }
        if (ok && changed && keys.has(c.join("/")))
          return false;
      }
      return true;
    });
  }
  parseNegate() {
    if (this.nonegate)
      return;
    const pattern = this.pattern;
    let negate = false;
    let negateOffset = 0;
    for (let i = 0; i < pattern.length && pattern.charAt(i) === "!"; i++) {
      negate = !negate;
      negateOffset++;
    }
    if (negateOffset)
      this.pattern = pattern.slice(negateOffset);
    this.negate = negate;
  }
  // Match the parts of a path against one row of the set. `resolved`
  // is the parts after level 2 resolves `.` and `..` in them, or the
  // same parts below level 2. Set partial to true to test if, for
  // example, "/a/b" matches the start of "/*/b/*/d". Partial means, if
  // you run out of file before you run out of pattern, then that's
  // fine, as long as all the parts match.
  #matchRow(file, resolved, pattern, partial) {
    let fileStartIndex = 0;
    let patternStartIndex = 0;
    const fh = this.isWindows ? uncHost(resolved) : -1;
    const ph = fh === -1 ? -1 : uncHost(pattern);
    if (ph !== -1) {
      const host = pattern[ph];
      const share = pattern[ph + 1];
      if (typeof host !== "string" || typeof share !== "string") {
        fileStartIndex = fh;
        patternStartIndex = ph;
      } else if (resolved[fh].toLowerCase() === host.toLowerCase() && resolved[fh + 1].toLowerCase() === share.toLowerCase()) {
        fileStartIndex = fh + 2;
        patternStartIndex = ph + 2;
      }
    } else if (this.isWindows) {
      const fileDrive = typeof file[0] === "string" && /^[a-z]:$/i.test(file[0]);
      const fileUNC = !fileDrive && file[0] === "" && file[1] === "" && file[2] === "?" && /^[a-z]:$/i.test(file[3]);
      const patternDrive = typeof pattern[0] === "string" && /^[a-z]:$/i.test(pattern[0]);
      const patternUNC = !patternDrive && pattern[0] === "" && pattern[1] === "" && pattern[2] === "?" && typeof pattern[3] === "string" && /^[a-z]:$/i.test(pattern[3]);
      const fdi = fileUNC ? 3 : fileDrive ? 0 : void 0;
      const pdi = patternUNC ? 3 : patternDrive ? 0 : void 0;
      if (typeof fdi === "number" && typeof pdi === "number") {
        const [fd, pd] = [
          file[fdi],
          pattern[pdi]
        ];
        if (fd.toLowerCase() === pd.toLowerCase()) {
          patternStartIndex = pdi + 1;
          fileStartIndex = fdi + 1;
        }
      }
    }
    file = resolved;
    if (pattern.includes(GLOBSTAR)) {
      return this.#matchGlobstar(file, pattern, partial, fileStartIndex, patternStartIndex);
    }
    return this.#matchOne(file, pattern, partial, fileStartIndex, patternStartIndex);
  }
  #matchGlobstar(file, pattern, partial, fileIndex, patternIndex) {
    const { head, body, tail, segments } = this.#getGlobstarParts(pattern, partial, patternIndex);
    if (head.length) {
      const headEnd = fileIndex + head.length;
      if (!this.#matchOne(file, head, partial, fileIndex, 0, headEnd)) {
        return false;
      }
      fileIndex += head.length;
      patternIndex += head.length;
    }
    let fileTailMatch = 0;
    if (tail.length) {
      if (tail.length + fileIndex > file.length)
        return false;
      let tailStart = file.length - tail.length;
      if (this.#matchOne(file, tail, partial, tailStart, 0)) {
        fileTailMatch = tail.length;
      } else {
        if (file[file.length - 1] !== "" || fileIndex + tail.length === file.length) {
          return false;
        }
        tailStart--;
        if (!this.#matchOne(file, tail, partial, tailStart, 0)) {
          return false;
        }
        fileTailMatch = tail.length + 1;
      }
    }
    if (!body.length) {
      let sawSome = !!fileTailMatch;
      for (let i = fileIndex; i < file.length - fileTailMatch; i++) {
        const f = String(file[i]);
        sawSome = true;
        if (f === "." || f === ".." || !this.options.dot && f.startsWith(".")) {
          return false;
        }
      }
      return partial || sawSome;
    }
    return !!this.#matchGlobStarBodySections(file, segments, file.length - fileTailMatch, fileIndex, 0, partial, 0, !!fileTailMatch, /* @__PURE__ */ new Set());
  }
  // Split the pattern into head, tail, and middle of ** delimited
  // parts. The tail has to be at the end, and the others just have to
  // be found in order from the head. These only depend on the pattern
  // row, so they are kept for the next path.
  #getGlobstarParts(pattern, partial, patternIndex) {
    let byStart = this.#globstarParts.get(pattern);
    if (!byStart) {
      byStart = [];
      this.#globstarParts.set(pattern, byStart);
    }
    const key = patternIndex * 2 + (partial ? 1 : 0);
    const found = byStart[key];
    if (found)
      return found;
    const firstgs = pattern.indexOf(GLOBSTAR, patternIndex);
    const lastgs = pattern.lastIndexOf(GLOBSTAR);
    const head = pattern.slice(patternIndex, firstgs);
    const body = pattern.slice(firstgs + 1, partial ? void 0 : lastgs);
    const tail = partial ? [] : pattern.slice(lastgs + 1);
    const segments = [[[], 0]];
    let current = segments[0];
    let nonGsParts = 0;
    const nonGsPartsSums = [0];
    for (const b of body) {
      if (b === GLOBSTAR) {
        nonGsPartsSums.push(nonGsParts);
        current = [[], 0];
        segments.push(current);
      } else {
        current[0].push(b);
        nonGsParts++;
      }
    }
    segments.forEach((b, i) => {
      b[1] = nonGsParts - nonGsPartsSums[i];
    });
    const parts = { head, body, tail, segments };
    byStart[key] = parts;
    return parts;
  }
  // return false for "nope, not matching"
  // return null for "not matching, cannot keep trying"
  #matchGlobStarBodySections(file, bodySegments, fileLength, fileIndex, bodyIndex, partial, globStarDepth, sawTail, tried) {
    const bs = bodySegments[bodyIndex];
    if (!bs) {
      if (partial) {
        return fileIndex >= fileLength || fileIndex === fileLength - 1 && file[fileIndex] === "";
      }
      for (let i = fileIndex; i < fileLength; i++) {
        sawTail = true;
        const f = file[i];
        if (f === "." || f === ".." || !this.options.dot && f.startsWith(".")) {
          return false;
        }
      }
      return sawTail;
    }
    const [body, need] = bs;
    const after = partial ? fileLength : fileLength - need;
    while (fileIndex <= after) {
      const key = bodyIndex * (file.length + 1) + fileIndex;
      if (tried.has(key))
        return false;
      tried.add(key);
      const m = this.#matchOne(file, body, partial, fileIndex, 0, fileIndex + body.length);
      if (m && globStarDepth < this.maxGlobstarRecursion) {
        const sub = this.#matchGlobStarBodySections(file, bodySegments, fileLength, fileIndex + body.length, bodyIndex + 1, partial, globStarDepth + 1, sawTail, tried);
        if (sub !== false) {
          return sub;
        }
      }
      if (fileIndex === after)
        break;
      const f = file[fileIndex];
      if (f === "." || f === ".." || !this.options.dot && f.startsWith(".")) {
        return false;
      }
      fileIndex++;
    }
    return partial || null;
  }
  #matchOne(file, pattern, partial, fileIndex, patternIndex, fileEnd = file.length) {
    let fi;
    let pi;
    let pl;
    let fl;
    for (fi = fileIndex, pi = patternIndex, fl = Math.min(fileEnd, file.length), pl = pattern.length; fi < fl && pi < pl; fi++, pi++) {
      let p = pattern[pi];
      let f = file[fi];
      if (p === false || p === GLOBSTAR) {
        return false;
      }
      if (!portionMatch(p, f))
        return false;
    }
    if (fi === fl && pi === pl) {
      return true;
    } else if (fi === fl) {
      return partial;
    } else if (pi === pl) {
      return fi === fl - 1 && file[fi] === "";
    } else {
      throw new Error("wtf?");
    }
  }
  braceExpand() {
    return braceExpand(this.pattern, this.options);
  }
  // Expand braces, except numeric ranges such as {0..999} with at
  // least RANGE_MIN values. Each of those stays in its pattern as
  // `<mark>0..999<mark>`, for the Matcher to test. If a range might
  // be inside a [...] class, expand all of them instead.
  #expandBraces() {
    const { pattern } = this;
    if (this.options.nobrace)
      return this.braceExpand();
    let code = 57344;
    while (pattern.includes(String.fromCharCode(code))) {
      if (++code > 63743)
        return this.braceExpand();
    }
    const mark = String.fromCharCode(code);
    let found = false;
    const marked = pattern.replace(rangeRe, (m, lo, hi) => {
      const a = Number(lo);
      const b = Number(hi);
      if (!Number.isSafeInteger(a) || !Number.isSafeInteger(b) || Math.abs(a - b) + 1 < RANGE_MIN) {
        return m;
      }
      found = true;
      return `${mark}${lo}..${hi}${mark}`;
    });
    if (!found)
      return this.braceExpand();
    const set = braceExpand(marked, this.options);
    for (const p of set) {
      for (const portion of p.split("/")) {
        const c = portion.indexOf("[");
        if (c !== -1 && c < portion.lastIndexOf(mark)) {
          return this.braceExpand();
        }
        if (!this.options.noext && inRepeatOrNegExt(portion, mark)) {
          return this.braceExpand();
        }
      }
    }
    this.#rangeMark = mark;
    return set;
  }
  parse(pattern) {
    assertValidPattern(pattern);
    const options = this.options;
    if (pattern === "**")
      return GLOBSTAR;
    if (pattern === "")
      return "";
    const { nocase, nocaseMagicOnly, noext = false, dot, normalize: normalize2 } = options;
    const rangeMark = this.#rangeMark;
    const lit2 = rangeMark && pattern.includes(rangeMark) ? void 0 : literal(pattern, noext);
    if (lit2 !== void 0 && !(nocase && !nocaseMagicOnly && pattern.toUpperCase() !== pattern.toLowerCase())) {
      return this.#norm(lit2);
    }
    if (this.#pending)
      return PENDING;
    let m = this.#matchers.get(pattern);
    if (!m) {
      if (!noext)
        assertValidExtglobs(pattern);
      m = new Matcher(pattern, {
        nocase,
        noext,
        dot,
        normalize: normalize2,
        ...rangeMark && { rangeMark }
      });
      this.#matchers.set(pattern, m);
    }
    return m;
  }
  #slashSplit(p) {
    if (this.preserveMultipleSlashes) {
      return p.split("/");
    } else if (this.isWindows && /^\/\/[^/]+/.test(p)) {
      return ["", ...p.split(/\/+/)];
    } else {
      return p.split(/\/+/);
    }
  }
  match(f, partial = this.partial) {
    if (this.comment) {
      return false;
    }
    if (this.empty) {
      return f === "";
    }
    if (f === "/" && partial) {
      return true;
    }
    const options = this.options;
    let split = this.#cachedSplit(f);
    if (!split) {
      if (!partial && !this.#form && (this.#endCheck || this.#literalCheck) && lastChecked !== f) {
        lastChecked = f;
        const can = this.#canMatch(f);
        if (can === "no")
          return options.flipNegate ? false : this.negate;
        if (can === "yes")
          return options.flipNegate ? true : !this.negate;
      }
      split = this.#split(f);
    }
    const ff = split.parts;
    const resolved = this.#level2 ? split.resolved ??= this.#levelTwoFileOptimize(ff) : ff;
    const set = this.set;
    let filename = ff[ff.length - 1];
    if (!filename) {
      for (let i = ff.length - 2; !filename && i >= 0; i--) {
        filename = ff[i];
      }
    }
    for (let r = 0; r < set.length; r++) {
      const pattern = set[r];
      const shape = partial ? void 0 : this.#shapes[r];
      const hit = shape === "base" ? portionMatch(pattern[0], filename) : shape ? this.#matchShape(resolved, pattern, shape) : options.matchBase && pattern.length === 1 ? this.#matchRow([filename], [filename], pattern, partial) : this.#matchRow(ff, resolved, pattern, partial);
      if (hit) {
        if (options.flipNegate) {
          return true;
        }
        return !this.negate;
      }
    }
    if (options.flipNegate) {
      return false;
    }
    return this.negate;
  }
  static defaults(def) {
    return minimatch.defaults(def).Minimatch;
  }
};
minimatch.Minimatch = Minimatch;
minimatch.escape = escape;
minimatch.unescape = unescape;

// src/planning/slicing.ts
var WAVE_CAP_MAX = 6;
var WAVE_CAP_MIN = 2;
var JOINING_AREAS = ["wiring", "gate-configs", "docs", "view"];
var LINT_CLEANUP_ID = "join-lint-cleanup";
var SENSITIVE_PATH_PATTERNS = [
  "**/auth/**",
  "**/*auth.*",
  "**/*signing*",
  "**/*signature*",
  "**/secrets/**",
  "**/*secret*",
  "**/*credential*",
  "**/*guard*",
  "**/*-gate.mjs",
  "runtime/hooks/**",
  "**/*payment*",
  "**/payments/**",
  "**/*billing*",
  "**/billing/**",
  "**/migrations/**",
  "**/*migration*",
  "**/roles/**",
  "**/*roles*",
  "**/permissions/**",
  "**/*permission*"
];
var TEST_GLOB = /(^|\/)(tests?|__tests__)(\/|$)|[._-](test|spec)\b|_test\./;
function waveCap(cores) {
  return Math.min(WAVE_CAP_MAX, Math.max(WAVE_CAP_MIN, Math.floor(cores / 2)));
}
var matchers = /* @__PURE__ */ new Map();
function matchesGlob(file, glob) {
  let matcher = matchers.get(glob);
  if (!matcher) {
    matcher = new Minimatch(glob, { dot: true });
    matchers.set(glob, matcher);
  }
  return matcher.match(file);
}
function ownsFile(workstream, file) {
  return workstream.owned_files.some((glob) => matchesGlob(file, glob));
}
function normalizeWorkstream(raw) {
  return {
    id: String(raw.id ?? ""),
    owned_files: [...raw.owned_files ?? []],
    acs: [...raw.acs ?? []],
    depends_on: [...raw.depends_on ?? []],
    provides_seams: [...raw.provides_seams ?? []],
    uses_seams: [...raw.uses_seams ?? []],
    risk: raw.risk === "routine" ? "routine" : "high",
    size_budget: { files: raw.size_budget?.files ?? Number.POSITIVE_INFINITY }
  };
}
function isSensitivePath(file) {
  return SENSITIVE_PATH_PATTERNS.some((glob) => matchesGlob(file, glob));
}
function joiningAreaOf(file) {
  if (file.startsWith("docs/") || file.endsWith(".md")) return "docs";
  if (file.startsWith(".paqad/") || /\.(ya?ml|toml)$/.test(file) || /(^|\/)[^/]*config[^/]*\.(json|[cm]?[jt]s)$/.test(file)) {
    return "gate-configs";
  }
  if (/\.(tsx|jsx|vue|svelte|css|scss|html)$/.test(file) || /(^|\/)(hud|view|ui)\//.test(file)) {
    return "view";
  }
  return "wiring";
}
function computeWaves(workstreams, cores) {
  const cap = waveCap(cores);
  const ids = new Set(workstreams.map((w) => w.id));
  const done = /* @__PURE__ */ new Set();
  const waves = [];
  let remaining = workstreams.map((w) => w.id);
  while (remaining.length > 0) {
    const ready = remaining.filter(
      (id) => workstreams.find((w) => w.id === id).depends_on.every((dep) => !ids.has(dep) || done.has(dep))
    );
    if (ready.length === 0) break;
    for (let i = 0; i < ready.length; i += cap) waves.push(ready.slice(i, i + cap));
    for (const id of ready) done.add(id);
    remaining = remaining.filter((id) => !done.has(id));
  }
  return waves;
}
function findCycle(workstreams) {
  const byId = new Map(workstreams.map((w) => [w.id, w]));
  const state = /* @__PURE__ */ new Map();
  const stack = [];
  const visit = (id) => {
    if (state.get(id) === "done") return null;
    if (state.get(id) === "visiting") return [...stack.slice(stack.indexOf(id)), id];
    state.set(id, "visiting");
    stack.push(id);
    for (const dep of byId.get(id).depends_on) {
      if (!byId.has(dep)) continue;
      const cycle = visit(dep);
      if (cycle) return cycle;
    }
    stack.pop();
    state.set(id, "done");
    return null;
  };
  for (const w of workstreams) {
    const cycle = visit(w.id);
    if (cycle) return cycle;
  }
  return null;
}
function validateSlicing(input) {
  const workstreams = input.workstreams.map(normalizeWorkstream);
  const violations = [];
  const add = (rule, subject) => {
    if (!violations.some((v) => v.rule === rule && v.subject === subject)) {
      violations.push({ rule, subject });
    }
  };
  const owned = /* @__PURE__ */ new Map();
  const leadFiles = [];
  for (const file of input.stepFiles) {
    const owners = workstreams.filter((w) => ownsFile(w, file)).map((w) => w.id);
    if (owners.length > 1) add("one-owner", file);
    if (owners.length === 0) leadFiles.push(file);
    for (const id of owners) owned.set(id, [...owned.get(id) ?? [], file]);
  }
  const providers = /* @__PURE__ */ new Map();
  for (const w of workstreams) for (const seam of w.provides_seams) providers.set(seam.name, w.id);
  for (const w of workstreams) {
    for (const seam of w.uses_seams) {
      const provider = providers.get(seam);
      if (provider !== void 0 && provider !== w.id && !w.depends_on.includes(provider)) {
        add("seam-only", w.id);
      }
    }
  }
  const acOwners = /* @__PURE__ */ new Map();
  for (const w of workstreams) {
    if (!w.owned_files.some((glob) => TEST_GLOB.test(glob))) add("acs-in-own-tests", w.id);
    for (const ac of w.acs) acOwners.set(ac, [...acOwners.get(ac) ?? [], w.id]);
  }
  for (const [ac, owners] of acOwners) if (owners.length > 1) add("acs-in-own-tests", ac);
  for (const ac of input.criteria ?? []) if (!acOwners.has(ac)) add("acs-in-own-tests", ac);
  const known = new Set(workstreams.map((w) => w.id));
  for (const w of workstreams) {
    for (const dep of w.depends_on) if (!known.has(dep)) add("acyclic", `${w.id} -> ${dep}`);
  }
  const cycle = findCycle(workstreams);
  if (cycle) add("acyclic", cycle.join(" -> "));
  for (const w of workstreams) {
    const files = owned.get(w.id) ?? [];
    if (files.length > w.size_budget.files) add("size-budget", w.id);
    const modules = new Set(files.map((f) => input.moduleOf(f)).filter((m) => m !== null));
    if (modules.size > 1) add("module-map", w.id);
    if (w.risk === "routine") {
      for (const file of files) if (isSensitivePath(file)) add("routine-on-sensitive", file);
    }
  }
  const joining = [];
  for (const area of JOINING_AREAS) {
    const files = leadFiles.filter((f) => joiningAreaOf(f) === area);
    if (files.length > 0) joining.push({ id: `join-${area}`, area, owned_files: files });
  }
  joining.push({ id: LINT_CLEANUP_ID, area: "lint-cleanup", owned_files: [] });
  return {
    violations,
    workstreams,
    waves: violations.some((v) => v.rule === "acyclic") ? [] : computeWaves(workstreams, input.cores),
    joining
  };
}
function renderSlicingViolation(violation) {
  return `slicing rule ${violation.rule}: ${violation.subject}`;
}
function seamJoiningEntry(seam, joining) {
  return joining.find((entry) => entry.owned_files.includes(seam.entry_file)) ?? joining.find((entry) => entry.area === "wiring") ?? null;
}
var STRONG_MODEL = "inherit";
var ROUTINE_MODEL = "sonnet";
var ESCALATE_AFTER_FAILURES = 2;
function sliceModel(risk, gateFailures) {
  if (risk === "high") return { model: STRONG_MODEL, effort: "high", escalated: false };
  if (gateFailures >= ESCALATE_AFTER_FAILURES) {
    return { model: STRONG_MODEL, effort: "high", escalated: true };
  }
  return { model: ROUTINE_MODEL, effort: "medium", escalated: false };
}
function sliceOutOfAttempts(risk, gateFailures) {
  return risk === "high" ? gateFailures >= ESCALATE_AFTER_FAILURES : gateFailures >= ESCALATE_AFTER_FAILURES + 1;
}

// src/decisions/scoring/sensitive.ts
var AGENT_POWER_CATEGORIES = [
  "authoring.agent_permission",
  "authoring.override",
  "authoring.risky_script"
];
var PERSONAL_DATA_CATEGORIES = ["analytics.pii_consent"];
var QUALITY_BAR_CATEGORIES = ["quality.ratchet_exception", "delivery.ci_red", "rules.proposal"];
var IRREVERSIBLE_PLAN_FLAGS = ["data-migration", "schema-change", "breaking-change"];
var MONEY_CHECKS = ["4.1", "12.4", "14.3"];
var SECURITY_LENSES = [8, 9, 12, ...PRIVACY_LENSES];
function mustFailed(scores, optionKey) {
  const option = scores[optionKey];
  if (!option) return false;
  return option.lenses.some((entry) => {
    if (!entry.applicable || !SECURITY_LENSES.includes(entry.lens)) return false;
    const lens2 = lensByNumber(entry.lens);
    return lens2?.checks.some((check, index) => check.must && entry.answers[index] !== "yes");
  });
}
function notYes(scores, optionKey, checkId) {
  const option = scores[optionKey];
  if (!option) return false;
  const [lensNumber, position] = checkId.split(".").map(Number);
  const entry = option.lenses.find((item) => item.lens === lensNumber);
  if (!entry || !entry.applicable) return false;
  return entry.answers[position - 1] !== "yes";
}
function sensitiveRowsFor(input) {
  const rows = [];
  if (AGENT_POWER_CATEGORIES.includes(input.category)) rows.push("agent-power");
  if (PERSONAL_DATA_CATEGORIES.includes(input.category)) rows.push("personal-data");
  if (QUALITY_BAR_CATEGORIES.includes(input.category)) rows.push("quality-bar");
  if ((input.paths ?? []).some((path2) => isSensitivePath(path2))) rows.push("sensitive-code");
  const irreversible = (input.planFlags ?? []).some(
    (flag) => IRREVERSIBLE_PLAN_FLAGS.includes(flag)
  );
  if (irreversible || input.undoClass === "cannot") rows.push("cannot-undo");
  const { scores, pickedKey } = input;
  if (scores && pickedKey && MONEY_CHECKS.some((id) => notYes(scores, pickedKey, id))) {
    rows.push("spends-money");
  }
  const keys = scores ? Object.keys(scores) : [];
  if (scores && keys.length > 0 && keys.every((key) => mustFailed(scores, key))) {
    rows.push("weakens-security");
  }
  if ((input.flags ?? []).length > 0) rows.push("flagged");
  return rows;
}
function mergeFlags(existing, raised) {
  return [
    .../* @__PURE__ */ new Set([...existing, ...raised.map((flag) => flag.trim()).filter((flag) => flag !== "")])
  ];
}
function evaluateSensitive(input, previous) {
  const flags = mergeFlags(previous?.flags ?? [], input.flags ?? []);
  const rows = sensitiveRowsFor({ ...input, flags });
  const merged = [.../* @__PURE__ */ new Set([...previous?.rows ?? [], ...rows])];
  return { sensitive: merged.length > 0 || previous?.sensitive === true, rows: merged, flags };
}

// src/decisions/scoring/auto.ts
var AUTO_SNAPSHOT_FILE = join5(PATHS.EVIDENCE_LEDGER_DIR, "decision-auto.json");
function autoDecisionsEnabled(projectRoot, env = process.env) {
  return resolveFrameworkConfig(projectRoot, env).decisions.auto === true;
}
function readSnapshots(projectRoot) {
  const path2 = join5(projectRoot, AUTO_SNAPSHOT_FILE);
  try {
    return JSON.parse(readFileSync5(path2, "utf8"));
  } catch {
    return {};
  }
}
function recordAutoAtStart(projectRoot, change) {
  const snapshots = readSnapshots(projectRoot);
  if (change in snapshots) return;
  const path2 = join5(projectRoot, AUTO_SNAPSHOT_FILE);
  mkdirSync5(dirname4(path2), { recursive: true });
  writeFileSync3(
    path2,
    `${JSON.stringify({ ...snapshots, [change]: autoDecisionsEnabled(projectRoot) }, null, 2)}
`
  );
}
function autoAppliesToChange(projectRoot, change, env = process.env) {
  if (!change || !autoDecisionsEnabled(projectRoot, env)) return false;
  return readSnapshots(projectRoot)[change] === true;
}
var AUTO_OFF_REASON = "Auto is off, or it was switched on after this change started.";
var NOT_SEPARATE_REASON = "An agent that works on the spec raised this question itself, so only a person answers.";
function belowBarReason(packet, stars) {
  const { retriesUsed, retriesLeft } = retryStatus(packet.scores, packet.retries);
  const rated = retriesUsed === 0 ? "at the first rating" : `after ${retriesUsed} retries`;
  const end = retriesLeft === 0 ? " No retry is left, so a person answers." : "";
  return `The best option has ${stars} stars ${rated}, below the bar of ${STAR_BAR}.${end}`;
}
function ratedOnPrivacy(scores) {
  return Object.values(scores).every(
    (option) => PRIVACY_LENSES.every((number) => option.lenses.some((entry) => entry.lens === number))
  );
}
var refuse = (reason) => ({ eligible: false, reason });
function autoEligibility(projectRoot, packet, env = process.env) {
  if (!autoAppliesToChange(projectRoot, packet.change, env)) {
    return refuse(AUTO_OFF_REASON);
  }
  if (packet.earlier_check?.status === "required") {
    return refuse("Earlier answers have to be checked first.");
  }
  if (packet.search_not_separate === true) {
    return refuse(NOT_SEPARATE_REASON);
  }
  const pick = packet.recommendation ?? void 0;
  if (packet.fixed === true) {
    if (!pick) return refuse("A fixed question with no recommendation is asked of a person.");
    const rows = evaluateSensitive({ category: packet.category }).rows;
    if (rows.length > 0)
      return refuse(`It is sensitive (${rows.join(", ")}), so a person answers.`);
    return { eligible: true, kind: "fixed", pick };
  }
  if (packet.score_check?.status !== "done" || packet.score_check.not_rated !== void 0) {
    return refuse("The question is not rated.");
  }
  if (!packet.scores || !pick || !packet.scores[pick]) {
    return refuse("The question has no rated first option.");
  }
  if (packet.sensitive?.sensitive === true) {
    return refuse("The question is sensitive, so only a person answers.");
  }
  if (!ratedOnPrivacy(packet.scores)) {
    return refuse(
      "This rating was made before the two privacy points existed, so a person answers."
    );
  }
  const independence = independenceOf(packet);
  if (!independence.independent) {
    return refuse(`${independence.reasons.join(" ")} So a person answers.`);
  }
  const stars = packet.scores[pick].stars;
  if (stars < STAR_BAR) {
    return refuse(belowBarReason(packet, stars));
  }
  const again = evaluateSensitive(
    {
      category: packet.category,
      undoClass: packet.undo_class?.class,
      scores: packet.scores,
      pickedKey: pick
    },
    packet.sensitive
  );
  if (again.sensitive) {
    return refuse(`The option about to be taken is sensitive (${again.rows.join(", ")}).`);
  }
  if (packet.adjudication?.status !== "done") {
    return {
      ...refuse("The Adjudicator has not checked the stars yet."),
      last_check_due: true
    };
  }
  return { eligible: true, kind: "rated", pick };
}

// src/feature-evidence/stage-ledger.ts
function resolveActiveFeature(projectRoot, sessionId, input = {}) {
  if (input.title !== void 0) {
    return mintAndActivate(projectRoot, sessionId, input.title, input);
  }
  const active = reconcileSessionControl(projectRoot, sessionId, input.now);
  if (active) {
    return active;
  }
  const inFlight = adoptableInFlightOnBranch(projectRoot, sessionId, input.now);
  if (inFlight.length >= 2) {
    throw new Error(
      `stage isolation: ${inFlight.length} in-flight feature bundles on this branch (${inFlight.join(", ")}) \u2014 a change must keep one identity, so paqad will not mint a third. Close or finish the extra bundle(s), or pass an explicit change (stage start --title \u2026), before continuing.`
    );
  }
  if (inFlight.length === 0) {
    const held = heldInFlightOnBranch(projectRoot, sessionId, input.now);
    if (held.length > 0) {
      const running = held.map((h) => `${h.dirName} (stage ${h.stage})`).join(", ");
      throw new Error(
        `another session is running a stage in the change on this branch: ${running}. paqad will not take that change over or write into it. Pass --title "<what you are building>" to stage start to open this session's own change.`
      );
    }
  }
  return mintAndActivate(projectRoot, sessionId, UNTITLED_FEATURE_TITLE, input);
}
function mintAndActivate(projectRoot, sessionId, title, input) {
  const minted = mintFeatureDirName({
    title,
    issue: input.issue,
    ulid: input.ulid,
    ulidSeed: input.ulidSeed
  });
  setActiveFeature(projectRoot, sessionId, minted.dirName, { lane: input.lane, now: input.now });
  return minted.dirName;
}
function featureStagePath(dirName) {
  return featureFilePath(dirName, "stageEvidence");
}
function appendFeatureStageRow(projectRoot, sessionId, dirName, row, now) {
  return appendChainedStageRow({ projectRoot, sessionId, dirName, row, now });
}
function recordChangeConstants(projectRoot, dirName, input, now) {
  const patch = {};
  if (input.adapter && input.adapter !== BACKSTOP_WRITER) patch.adapter = input.adapter;
  if (input.lane) patch.lane = input.lane;
  if (input.lane && input.laneSource) patch.laneSource = input.laneSource;
  if (input.branch) patch.branch = input.branch;
  if (input.baseBranch) patch.base_branch = input.baseBranch;
  if (input.kind) patch.kind = input.kind;
  if (Object.keys(patch).length > 0) {
    updateFeatureRecord(projectRoot, dirName, patch, now);
  }
}
function readFeatureStageUnit(projectRoot, dirName) {
  return readUnitFile(projectRoot, featureStagePath(dirName));
}
function foldFeature(projectRoot, sessionId, dirName) {
  const rows = readFeatureStageUnit(projectRoot, dirName);
  const fold = foldRowsWithKey(rows, {
    sessionId,
    changeKey: dirName,
    promptOrdinal: 0,
    lane: readChangeConstants(projectRoot, dirName, rows).lane
  });
  return augmentWithBundleArtifacts(fold, {
    plan: bundleFileNonEmpty(projectRoot, dirName, "plan"),
    specification: bundleFileNonEmpty(projectRoot, dirName, "specification")
  });
}
function recordedLaneOrFull(projectRoot, sessionId, dirName) {
  if (!dirName) return "full";
  try {
    return foldFeature(projectRoot, sessionId, dirName).lane ?? "full";
  } catch {
    return "full";
  }
}
function bundleFileNonEmpty(projectRoot, dirName, file) {
  try {
    return readFileSync6(join6(projectRoot, featureFilePath(dirName, file))).length > 0;
  } catch {
    return false;
  }
}
function currentFeature(projectRoot, sessionId, now) {
  return reconcileSessionControl(projectRoot, sessionId, now);
}
function resolveActiveChange(projectRoot, hint) {
  const sessionId = resolveSessionId(
    projectRoot,
    hint ?? process.env.SE_SESSION ?? process.env.CLAUDE_SESSION_ID ?? null
  );
  const dirName = currentFeature(projectRoot, sessionId);
  return dirName ? { dirName, sessionId, key: featureChangeKey(dirName) } : null;
}
function activeChangeKey(projectRoot, hint) {
  return resolveActiveChange(projectRoot, hint)?.key ?? null;
}
function peekActiveChangeKey(projectRoot, hint) {
  const sessionId = (hint ?? process.env.SE_SESSION ?? process.env.CLAUDE_SESSION_ID ?? "").trim();
  if (sessionId === "") return null;
  const active = readSessionControl(projectRoot, sessionId).active;
  if (active === null || !isBundleMaterialized(projectRoot, active)) return null;
  if (isBundleClosed(projectRoot, active)) return null;
  return featureChangeKey(active);
}
function openFeatureChange(projectRoot, sessionId, input) {
  const dirName = resolveActiveFeature(projectRoot, sessionId, input);
  const gitState = readGitState(projectRoot);
  const seeded = seedFeatureRecord(projectRoot, dirName, {
    adapter: input.adapter,
    sessionId,
    lane: input.lane ?? null,
    branch: gitState.branch ?? null,
    baseBranch: gitState.base_branch ?? null,
    kind: input.kind,
    now: input.now
  });
  if (seeded) {
    try {
      recordAutoAtStart(projectRoot, featureChangeKey(dirName));
    } catch {
    }
    recordChangeConstants(
      projectRoot,
      dirName,
      {
        adapter: input.adapter,
        lane: input.lane ?? null,
        branch: gitState.branch ?? null,
        baseBranch: gitState.base_branch ?? null,
        kind: input.kind
      },
      input.now
    );
  }
  const hasOpen = readFeatureStageUnit(projectRoot, dirName).some((row) => row.kind === "open");
  if (!hasOpen) {
    appendFeatureStageRow(projectRoot, sessionId, dirName, { kind: "open" }, input.now);
    try {
      seedFeatureDelivery(projectRoot, dirName, {
        sessionId,
        recordedAt: (input.now ?? (() => /* @__PURE__ */ new Date()))().toISOString(),
        startCommit: gitState.head_commit ?? null
      });
    } catch {
    }
  }
  return dirName;
}
function closeActiveFeature(projectRoot, sessionId, now) {
  const active = currentFeature(projectRoot, sessionId);
  if (!active) {
    return;
  }
  const rows = readFeatureStageUnit(projectRoot, active);
  if (rows.length > 0 && !isBundleClosed(projectRoot, active)) {
    appendFeatureStageRow(
      projectRoot,
      sessionId,
      active,
      {
        kind: "close",
        event_status: "completed",
        note: "closed; active pointer released"
      },
      now
    );
  }
  updateFeatureRecord(projectRoot, active, { status: "done" }, now);
  markDone(projectRoot, sessionId, active, now);
  removeChangeCheckpoints(projectRoot, featureChangeKey(active));
}
function resolveFeatureRef(projectRoot, sessionId, ref) {
  const control = readSessionControl(projectRoot, sessionId);
  const known = [...control.paused].reverse();
  if (control.active) {
    known.push(control.active);
  }
  const onDisk = listFeatureDirs(projectRoot).filter((dirName) => !known.includes(dirName));
  const needle = ref.trim().replace(/^#/, "");
  for (const candidates of [known, onDisk]) {
    const match2 = matchFeatureRef(candidates, ref, needle);
    if (match2) {
      return match2;
    }
  }
  return null;
}
function matchFeatureRef(candidates, ref, needle) {
  for (const dirName of candidates) {
    if (dirName === ref || dirName === needle) {
      return dirName;
    }
    const parts = parseFeatureDirName(dirName);
    if (!parts) {
      continue;
    }
    if (parts.ulid === needle || parts.issue === needle || parts.slug === needle) {
      return dirName;
    }
  }
  for (const dirName of candidates) {
    const parts = parseFeatureDirName(dirName);
    if (parts && parts.slug.includes(needle)) {
      return dirName;
    }
  }
  return null;
}
function resumeFeatureByRef(projectRoot, sessionId, ref, now) {
  const dirName = resolveFeatureRef(projectRoot, sessionId, ref);
  if (!dirName) {
    return null;
  }
  if (isBundleClosed(projectRoot, dirName)) {
    appendFeatureStageRow(
      projectRoot,
      sessionId,
      dirName,
      { kind: "open", note: "reopened via resume" },
      now
    );
    updateFeatureRecord(projectRoot, dirName, { status: "active" }, now);
  }
  if (resumeFeature(projectRoot, sessionId, dirName, now)) {
    return dirName;
  }
  setActiveFeature(projectRoot, sessionId, dirName, { now, writtenBy: "resume" });
  return dirName;
}

export {
  documentSessionId,
  stampFeatureDocument,
  readFeatureIndexEntries,
  writeFeatureIndexDocument,
  CHECKPOINT_REF_ROOT,
  checkpointRefName,
  diffSinceCheckpoint,
  writeCheckpoint,
  readCheckpoint,
  removeChangeCheckpoints,
  GIT_CHECKPOINT_REFS,
  PINNED_DIFF_ARGS,
  gitPathList,
  changedFilesSince,
  addedLinesSince,
  isPaqadArtifactPath,
  TICKET_ACTION_IDS,
  readFeatureDelivery,
  refreshCommitSplit,
  readChangeStartPoint,
  setCommitDecision,
  recordLinkAttempt,
  reconcileDeliveryFromGit,
  stampMergeCommit,
  resolveDeliveryFeatureByBranch,
  recordCommitForBranch,
  recordShip,
  queueTicketAction,
  settleTicketAction,
  pendingTicketActions,
  BUNDLE_LOCK_NAME,
  LEDGER_LOCK_STALE_MS,
  bundleLockPath,
  agentRoles,
  improvementsProven,
  withIndependence,
  LENS_VERSION,
  STAR_BAR,
  SCRIPT_ANSWERED_CHECK,
  LENSES,
  READABLE_LENSES,
  LENS_ORDER_FOR_TIES,
  lensByNumber,
  UNDO_CLASSES,
  LEFT_BEHIND_KINDS,
  ScoringRefusal,
  NotYetRefusal,
  lensScoreFor,
  missedChecksFor,
  scoreOption,
  summarize,
  weakestLens,
  scoresMatchAnswers,
  weakestPointText,
  MAX_RETRIES,
  retryStatus,
  firstRound,
  replaceRound,
  nextRound,
  Minimatch,
  LINT_CLEANUP_ID,
  ownsFile,
  validateSlicing,
  renderSlicingViolation,
  seamJoiningEntry,
  sliceModel,
  sliceOutOfAttempts,
  sensitiveRowsFor,
  evaluateSensitive,
  autoAppliesToChange,
  AUTO_OFF_REASON,
  NOT_SEPARATE_REASON,
  autoEligibility,
  resolveActiveFeature,
  featureStagePath,
  appendFeatureStageRow,
  recordChangeConstants,
  readFeatureStageUnit,
  foldFeature,
  recordedLaneOrFull,
  currentFeature,
  resolveActiveChange,
  activeChangeKey,
  peekActiveChangeKey,
  openFeatureChange,
  closeActiveFeature,
  resolveFeatureRef,
  resumeFeatureByRef
};
