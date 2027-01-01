import { createRequire as __paqadCreateRequire } from 'module'; const require = __paqadCreateRequire(import.meta.url);
import {
  isSafeSessionId
} from "./chunk-ER52CZAN.js";
import {
  activeChangeKey
} from "./chunk-6YEMWIGA.js";
import {
  appendSessionEvent,
  currentOrdinal,
  openSessionDoc,
  readSessionDoc
} from "./chunk-YYYZFR4S.js";
import {
  explicitSessionHint,
  readLedgerSessionId,
  resolveHookSession
} from "./chunk-QIG7IVEX.js";
import {
  init_esm_shims
} from "./chunk-PDIDASFF.js";

// src/decisions/rating-agents.ts
init_esm_shims();
var RATING_AGENT_DOC_TYPE = "paqad.rating-agent";
function isSafeSession(id) {
  return typeof id === "string" && isSafeSessionId(id);
}
function recordRatingAgentStart(projectRoot, start) {
  const resolved = resolveHookSession(projectRoot, start.payload);
  const sessions = new Set([resolved, start.payload?.session_id].filter(isSafeSession));
  for (const session of sessions) {
    const ordinal = currentOrdinal(projectRoot, RATING_AGENT_DOC_TYPE, session) || openSessionDoc(projectRoot, RATING_AGENT_DOC_TYPE, session).ordinal;
    appendSessionEvent(projectRoot, RATING_AGENT_DOC_TYPE, session, ordinal, {
      kind: "start",
      agent_kind: start.kind,
      agent_id: start.agentId,
      change: activeChangeKey(projectRoot, session)
    });
  }
}
function unsavedFinderRuns(projectRoot, change, since) {
  const session = explicitSessionHint()?.trim() || readLedgerSessionId(projectRoot);
  if (!isSafeSession(session)) return 0;
  return readSessionDoc(projectRoot, RATING_AGENT_DOC_TYPE, session).filter(
    (row) => row.agent_kind === "choice-finder" && row.change === change && String(row.recorded_at ?? row.ts) > since
  ).length;
}
function assertNotChoiceFinder(projectRoot, action) {
  if (provenAgentId(projectRoot, "choice-finder") !== void 0) {
    throw new Error(
      `The choice finder cannot ${action}. It hands its result to paqad-ai spec choices record.`
    );
  }
}
function provenAgentId(projectRoot, kind) {
  const claimed = process.env.SE_AGENT_ID?.trim();
  const session = explicitSessionHint()?.trim() || readLedgerSessionId(projectRoot);
  if (!claimed || !isSafeSession(session)) return void 0;
  const started = readSessionDoc(projectRoot, RATING_AGENT_DOC_TYPE, session).some(
    (row) => row.agent_kind === kind && row.agent_id === claimed
  );
  return started ? claimed : void 0;
}

export {
  RATING_AGENT_DOC_TYPE,
  recordRatingAgentStart,
  unsavedFinderRuns,
  assertNotChoiceFinder,
  provenAgentId
};
