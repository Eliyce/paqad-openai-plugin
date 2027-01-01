import { createRequire as __paqadCreateRequire } from 'module'; const require = __paqadCreateRequire(import.meta.url);
import {
  CAPABILITY_IMPLS,
  clearRuleStopRecord,
  frontendTriggerOrFault,
  isManagedEnv,
  takeAllowedOnce,
  visualEvidenceFlagOn,
  writeRuleStopRecord
} from "../chunk-UVR6JWF5.js";
import "../chunk-CVEPEIAG.js";
import "../chunk-SEBVUBR6.js";
import "../chunk-ZRSYW7EM.js";
import "../chunk-SIZDG4DZ.js";
import "../chunk-FPEFCO65.js";
import "../chunk-CM2555RO.js";
import "../chunk-KONXSQ5K.js";
import "../chunk-7TVXSXHJ.js";
import "../chunk-FMDJ5QCN.js";
import "../chunk-DK3CQXEG.js";
import "../chunk-ZZHK22UO.js";
import "../chunk-ER52CZAN.js";
import "../chunk-266YW6K3.js";
import "../chunk-XMY2VBLP.js";
import "../chunk-SK6DKHGM.js";
import "../chunk-WZE4S3OF.js";
import "../chunk-L7IDMSRD.js";
import "../chunk-SOU7BFWB.js";
import "../chunk-LGMOYUA6.js";
import "../chunk-EYGHQ6A7.js";
import {
  appendHooksLog
} from "../chunk-EOQTYPOS.js";
import "../chunk-ZK6JEM2D.js";
import "../chunk-HYIZXKTE.js";
import "../chunk-BAS5SDJI.js";
import "../chunk-BXSPAZLW.js";
import "../chunk-NLX7Z3ZU.js";
import "../chunk-7XXWG735.js";
import {
  capabilitiesForSeam
} from "../chunk-YL63IXDG.js";
import "../chunk-OVIKPURL.js";
import "../chunk-GJCIWUQ6.js";
import "../chunk-YBQ2I74D.js";
import "../chunk-ZWGZQSD3.js";
import "../chunk-IJQJMKTP.js";
import "../chunk-OH5GVPPV.js";
import "../chunk-QOUHDXNV.js";
import "../chunk-MMKZHFPD.js";
import "../chunk-43I3RSUC.js";
import "../chunk-Z7NG3ORI.js";
import "../chunk-Z3GKI4UC.js";
import "../chunk-PNO4PFM3.js";
import "../chunk-G3L4Y7SZ.js";
import "../chunk-DWTGLVBD.js";
import "../chunk-YOEJRROL.js";
import {
  hudLastBlockPath
} from "../chunk-CMZQJIEB.js";
import "../chunk-2LUWFL2L.js";
import "../chunk-LXMWETDG.js";
import {
  currentFeature
} from "../chunk-6YEMWIGA.js";
import "../chunk-XLTEZBGY.js";
import "../chunk-7Q7CAMLS.js";
import "../chunk-XDQSKQ4S.js";
import "../chunk-IJGQZFC3.js";
import "../chunk-AOQPGSR4.js";
import "../chunk-36YC4F3T.js";
import "../chunk-DSHVHBCW.js";
import "../chunk-VKVS4W2R.js";
import "../chunk-CZ7VYN4P.js";
import "../chunk-JHNXF3Q2.js";
import "../chunk-E5CHP6L3.js";
import "../chunk-5TYETIDF.js";
import "../chunk-IPJ5DASU.js";
import "../chunk-MOP3GRA2.js";
import "../chunk-NEHBGWHK.js";
import "../chunk-6TPME3FF.js";
import "../chunk-WREUBNLW.js";
import "../chunk-X6LTYNW4.js";
import "../chunk-YYYZFR4S.js";
import {
  resolveSessionId
} from "../chunk-QIG7IVEX.js";
import "../chunk-KCKBSNXX.js";
import {
  featureFilePath
} from "../chunk-AC2IOJRH.js";
import "../chunk-MGZHSGCH.js";
import {
  PATHS
} from "../chunk-NACMWU6D.js";
import {
  init_esm_shims
} from "../chunk-PDIDASFF.js";

// src/kernel/gate.ts
init_esm_shims();

// src/visual-evidence/reminder.ts
init_esm_shims();
import { existsSync, mkdirSync, writeFileSync } from "fs";
import { isAbsolute, join, relative } from "path";
var VISUAL_EVIDENCE_REMINDER = "This is a frontend change and visual evidence is on. Before review, run `paqad-ai visual-evidence run` or attach screenshots with `paqad-ai visual-evidence attach`.";
var REMINDER_MARKER_DIR = join(PATHS.AGENCY_SESSION_DIR, "visual-evidence-reminded");
function visualEvidenceReminder(input) {
  const { projectRoot } = input;
  if (!visualEvidenceFlagOn(projectRoot)) return null;
  const targets = input.targetPaths.map(
    (target) => isAbsolute(target) ? relative(projectRoot, target) : target
  );
  if (!frontendTriggerOrFault(projectRoot, targets).triggered) return null;
  const dirName = currentFeature(projectRoot, resolveSessionId(projectRoot, input.sessionId));
  if (!dirName) return null;
  if (existsSync(join(projectRoot, featureFilePath(dirName, "visualEvidence")))) return null;
  const marker = join(projectRoot, REMINDER_MARKER_DIR, dirName);
  try {
    mkdirSync(join(projectRoot, REMINDER_MARKER_DIR), { recursive: true });
    writeFileSync(marker, `${(/* @__PURE__ */ new Date()).toISOString()}
`, { encoding: "utf8", flag: "wx" });
  } catch {
    return null;
  }
  return VISUAL_EVIDENCE_REMINDER;
}

// src/kernel/gate.ts
var ALLOW_ONCE_REASON = "You allowed this edit once in the paqad HUD, and paqad recorded the override. Approve to run it.";
function reminderContext(projectRoot, env, payload) {
  try {
    return visualEvidenceReminder({
      projectRoot,
      targetPaths: payload?.targetPaths ?? (payload?.targetPath ? [payload.targetPath] : []),
      sessionId: payload?.sessionId ?? env.CLAUDE_SESSION_ID ?? null
    }) ?? "";
  } catch {
    return "";
  }
}
function errorKind(error) {
  if (error && typeof error === "object" && "code" in error && typeof error.code === "string") {
    return error.code;
  }
  return error instanceof Error ? error.name : "unknown";
}
function callerLoadedFramework(entryLoaded) {
  try {
    return entryLoaded?.() === true;
  } catch {
    return false;
  }
}
function syncRuleStopRecord(projectRoot, env, payload, blocking, entryLoaded) {
  const sessionId = payload?.sessionId ?? env.CLAUDE_SESSION_ID;
  if (!sessionId) return;
  const violation = blocking.flatMap((outcome) => outcome.violations ?? [])[0];
  const sole = blocking.length === 1 && (blocking[0]?.violations?.length ?? 0) > 0 && callerLoadedFramework(entryLoaded);
  try {
    if (!violation) {
      if (blocking.length === 0) clearRuleStopRecord(projectRoot, sessionId);
      return;
    }
    writeRuleStopRecord({
      projectRoot,
      sessionId,
      rule: violation.rule_id,
      title: violation.title ?? null,
      file: violation.file,
      toolUseId: payload?.toolUseId ?? null,
      managed: isManagedEnv(env),
      sole,
      toolInput: payload?.toolInput
    });
  } catch (error) {
    appendHooksLog(
      projectRoot,
      `capability-gate rule-stop record not written: ${errorKind(error)} ${hudLastBlockPath(projectRoot, sessionId)}`
    );
  }
}
function allowedOnce(projectRoot, env, payload, blocking) {
  try {
    const sessionId = payload?.sessionId ?? env.CLAUDE_SESSION_ID;
    if (!sessionId || isManagedEnv(env)) return false;
    if (payload?.adapter !== void 0 && payload.adapter !== "claude-code") return false;
    const violations = blocking.length === 1 ? blocking[0]?.violations ?? [] : [];
    const violation = violations.length === 1 ? violations[0] : void 0;
    if (!violation) return false;
    const taken = takeAllowedOnce(projectRoot, sessionId, {
      toolUseId: payload?.toolUseId,
      rule: violation.rule_id,
      file: violation.file
    });
    if (taken) {
      appendHooksLog(
        projectRoot,
        `capability-gate allowed once: asked for ${violation.rule_id} on ${violation.file} (tool_use_id ${payload?.toolUseId})`
      );
    }
    return taken;
  } catch (error) {
    appendHooksLog(projectRoot, `capability-gate allowed-once check failed: ${errorKind(error)}`);
    return false;
  }
}
async function runCapabilityGate(input) {
  const { projectRoot, seam, env = process.env, payload, entryLoaded, startedAt, now } = input;
  const outcomes = [];
  const narrations = [];
  const contexts = [];
  for (const descriptor of capabilitiesForSeam(seam)) {
    const capability = CAPABILITY_IMPLS.get(descriptor.id);
    if (!capability) {
      continue;
    }
    const outcome = await capability.evaluate({
      projectRoot,
      seam,
      env,
      payload,
      ...startedAt === void 0 ? {} : { startedAt },
      ...now ? { now } : {}
    });
    if (outcome.narration) {
      narrations.push(outcome.narration);
    }
    if (outcome.context) {
      contexts.push(outcome.context);
    }
    if (outcome.ran && outcome.summary) {
      outcomes.push(outcome);
    }
  }
  const narration = narrations.join("\n");
  const context = seam === "pre-mutation" ? [...contexts, reminderContext(projectRoot, env, payload)].filter(Boolean).join("\n") : "";
  const blocking = outcomes.filter((outcome) => outcome.blocking);
  if (seam === "pre-mutation" && allowedOnce(projectRoot, env, payload, blocking)) {
    return { block: false, ask: ALLOW_ONCE_REASON, summary: "", narration, context };
  }
  if (seam === "pre-mutation") {
    syncRuleStopRecord(projectRoot, env, payload, blocking, entryLoaded);
  }
  if (blocking.length > 0) {
    return {
      block: true,
      summary: blocking.map((outcome) => outcome.summary).join("\n"),
      narration,
      context
    };
  }
  return {
    block: false,
    summary: outcomes.map((outcome) => outcome.summary).join("\n"),
    narration,
    context
  };
}
export {
  ALLOW_ONCE_REASON,
  runCapabilityGate
};
