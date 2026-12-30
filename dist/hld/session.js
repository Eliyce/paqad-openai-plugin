import { createRequire as __paqadCreateRequire } from 'module'; const require = __paqadCreateRequire(import.meta.url);
import {
  formatAge,
  readHld,
  readWaitingIndex,
  resumeLine,
  sessionWaitingLine
} from "../chunk-ZD2MZCQI.js";
import {
  currentFeature,
  resumeFeatureByRef
} from "../chunk-F7P3IXFB.js";
import "../chunk-M4VUC7ZQ.js";
import "../chunk-7Q7CAMLS.js";
import "../chunk-XDQSKQ4S.js";
import "../chunk-IJGQZFC3.js";
import "../chunk-AOQPGSR4.js";
import "../chunk-RKPWUQYL.js";
import "../chunk-FHFIROHD.js";
import "../chunk-FUYR3466.js";
import "../chunk-7S67ICQC.js";
import "../chunk-JHNXF3Q2.js";
import {
  detectTicketLinks,
  detectTicketRefs
} from "../chunk-E5CHP6L3.js";
import "../chunk-5TYETIDF.js";
import {
  loadGitWorkflow
} from "../chunk-JLKMQSTU.js";
import "../chunk-MOP3GRA2.js";
import "../chunk-NEHBGWHK.js";
import "../chunk-6TPME3FF.js";
import "../chunk-WREUBNLW.js";
import "../chunk-X6LTYNW4.js";
import "../chunk-YYYZFR4S.js";
import "../chunk-RVKG3RT7.js";
import "../chunk-JQ4JKS7N.js";
import "../chunk-Y2N5CHJ2.js";
import "../chunk-MGZHSGCH.js";
import "../chunk-NACMWU6D.js";
import {
  init_esm_shims
} from "../chunk-PDIDASFF.js";

// src/hld/session.ts
init_esm_shims();
function stillWaiting(projectRoot, entry) {
  return readHld(projectRoot, entry.dir)?.state === "awaiting_sign_off";
}
function waitingSignOffLines(projectRoot, now = /* @__PURE__ */ new Date()) {
  return readWaitingIndex(projectRoot).filter((entry) => stillWaiting(projectRoot, entry)).map((entry) => sessionWaitingLine(entry.ref, formatAge(entry.posted_at, now)));
}
function waitingSignOffText(projectRoot, now = /* @__PURE__ */ new Date()) {
  const lines = waitingSignOffLines(projectRoot, now);
  return lines.length === 0 ? null : lines.join("\n");
}
function sourceRefs(projectRoot, prompt) {
  const refs = [];
  for (const source of Object.values(loadGitWorkflow(projectRoot).config.tickets.sources)) {
    try {
      for (const match of prompt.matchAll(new RegExp(source.pattern, "g"))) refs.push(match[0]);
    } catch {
      continue;
    }
  }
  return refs;
}
function names(entry, candidates) {
  const ref = entry.ref.toLowerCase();
  return candidates.some((candidate) => {
    const value = candidate.toLowerCase();
    return value === ref || value.startsWith("#") && ref.endsWith(value);
  });
}
function resumeWaitingByPrompt(projectRoot, sessionId, prompt, now) {
  const waiting = readWaitingIndex(projectRoot);
  if (waiting.length === 0) return null;
  const candidates = [
    ...detectTicketRefs(prompt, "generic"),
    ...detectTicketLinks(prompt).map((link) => link.ref),
    ...sourceRefs(projectRoot, prompt)
  ];
  if (candidates.length === 0) return null;
  const active = currentFeature(projectRoot, sessionId, now);
  const entry = waiting.find(
    (item) => item.dir !== active && names(item, candidates) && stillWaiting(projectRoot, item)
  );
  if (!entry) return null;
  const resumed = resumeFeatureByRef(projectRoot, sessionId, entry.dir, now);
  return resumed === null ? null : resumeLine(entry.ref);
}
export {
  resumeWaitingByPrompt,
  waitingSignOffLines,
  waitingSignOffText
};
