import { createRequire as __paqadCreateRequire } from 'module'; const require = __paqadCreateRequire(import.meta.url);
import {
  changeCostWindow,
  computeChangeCost,
  updateCostCache,
  updateSessionCostCache,
  writeChangeCost
} from "../chunk-SEBVUBR6.js";
import "../chunk-ZZHK22UO.js";
import {
  readRouteTurns
} from "../chunk-EYGHQ6A7.js";
import "../chunk-EOQTYPOS.js";
import "../chunk-ZWGZQSD3.js";
import {
  readWorkflowState
} from "../chunk-43I3RSUC.js";
import "../chunk-PNO4PFM3.js";
import "../chunk-CMZQJIEB.js";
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
  hookSessionCandidates,
  resolveHookSession
} from "../chunk-QIG7IVEX.js";
import "../chunk-KCKBSNXX.js";
import "../chunk-AC2IOJRH.js";
import "../chunk-MGZHSGCH.js";
import "../chunk-NACMWU6D.js";
import {
  init_esm_shims
} from "../chunk-PDIDASFF.js";

// src/cost/hook-cost.ts
init_esm_shims();
function refreshChangeCostFromHook(input) {
  const sessionId = resolveHookSession(input.projectRoot, input.payload);
  const dirName = currentFeature(input.projectRoot, sessionId);
  if (!dirName) {
    keepSessionTranscript(
      input,
      hookSessionCandidates(input.projectRoot, input.payload)[0] ?? sessionId
    );
    return "no-feature";
  }
  const window = changeCostWindow(input.projectRoot, dirName, input.now);
  if (window === null) return "no-window";
  updateCostCache({
    projectRoot: input.projectRoot,
    sessionId,
    dirName,
    payload: input.payload,
    floor: window.from
  });
  const record = computeChangeCost(input.projectRoot, dirName, { now: input.now });
  if (record === null) return "no-window";
  if (record.sources === 0) return "no-sources";
  writeChangeCost(input.projectRoot, dirName, record, sessionId);
  return "written";
}
function sessionFloor(projectRoot, sessionId, now) {
  return readRouteTurns(projectRoot, sessionId)[0]?.at ?? readWorkflowState(projectRoot, sessionId).turn_started_at ?? now().toISOString();
}
function keepSessionTranscript(input, sessionId) {
  updateSessionCostCache({
    projectRoot: input.projectRoot,
    sessionId,
    payload: input.payload,
    floor: sessionFloor(input.projectRoot, sessionId, input.now ?? (() => /* @__PURE__ */ new Date()))
  });
}
export {
  refreshChangeCostFromHook
};
