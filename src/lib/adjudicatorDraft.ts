import {
  compareTokenForPath,
  describeCategoricalPath,
  getCategoricalRaw,
  mergeMissedInstrumentNames,
  relatedDiscrepancyPaths,
  setCategoricalRaw,
} from "@/lib/categoricalFields";
import { timeToSeconds } from "@/lib/temporalMetrics";

const TEXT_KEYS = new Set([
  "procedureTypeCorrection",
  "expertCorrection",
  "spatialPositioningCorrection",
  "expertCorrectDescription",
  "missedStepsCorrection",
  "nextActionCorrection",
  "nomenclatureCorrection",
  "hallucinationNotes",
]);

/**
 * Paths the final adjudicator may change: the fields that still disagree,
 * plus the follow-up text for that same question. A matching sibling question
 * on the same phase is not included.
 */
export function adjudicatorEditablePaths(openPaths: string[]): Set<string> {
  const out = new Set<string>();
  for (const p of openPaths) {
    if (p.endsWith(".trueStartTime") || p.endsWith(".trueEndTime")) continue;
    for (const rel of relatedDiscrepancyPaths(p)) {
      if (rel.endsWith(".trueStartTime") || rel.endsWith(".trueEndTime")) continue;
      out.add(rel);
    }
  }
  return out;
}

function collectPaths(
  node: unknown,
  prefix: string,
  text: Set<string>,
  categorical: Set<string>,
  times: Set<string>,
) {
  if (!node || typeof node !== "object") return;
  if (prefix === "level4" || prefix === "level5" || prefix.startsWith("level4.") || prefix.startsWith("level5.")) {
    return;
  }
  if (Array.isArray(node)) {
    node.forEach((el, i) =>
      collectPaths(el, prefix ? `${prefix}.${i}` : String(i), text, categorical, times),
    );
    return;
  }
  for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
    if (k === "level4" || k === "level5") continue;
    const p = prefix ? `${prefix}.${k}` : k;
    if (k === "trueStartTime" || k === "trueEndTime") {
      times.add(p);
      continue;
    }
    if (TEXT_KEYS.has(k)) {
      text.add(p);
      continue;
    }
    if (v && typeof v === "object") {
      collectPaths(v, p, text, categorical, times);
      continue;
    }
    if (
      k.endsWith("Correct") ||
      k.endsWith("Accurate") ||
      k.endsWith("Standardized") ||
      k === "incorrectReason" ||
      k === "phaseErrorType" ||
      k === "surgeryCompleted" ||
      k === "safetyCheckPass" ||
      k === "missedInstrumentsCount" ||
      k === "missedPhasesCount"
    ) {
      categorical.add(p);
    }
  }
}

function concatTexts(gradings: unknown[], path: string): string {
  const seen = new Set<string>();
  const parts: string[] = [];
  for (const g of gradings) {
    const raw = getCategoricalRaw(g, path);
    const s = typeof raw === "string" ? raw.trim() : "";
    if (!s || seen.has(s)) continue;
    seen.add(s);
    parts.push(s);
  }
  return parts.join(" | ");
}

function secondsToClock(total: number): string {
  const s = Math.max(0, Math.round(total));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(h)}:${pad(m)}:${pad(sec)}`;
}

function meanTime(gradings: unknown[], path: string): string | null {
  const secs: number[] = [];
  for (const g of gradings) {
    const raw = getCategoricalRaw(g, path);
    const n = typeof raw === "string" ? timeToSeconds(raw) : null;
    if (n != null) secs.push(n);
  }
  if (secs.length === 0) return null;
  const avg = secs.reduce((a, b) => a + b, 0) / secs.length;
  return secondsToClock(avg);
}

function unionStrings(gradings: unknown[], path: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const g of gradings) {
    const raw = getCategoricalRaw(g, path);
    const list = Array.isArray(raw) ? raw : [];
    for (const item of list) {
      const s = String(item ?? "").trim();
      const key = s.toLowerCase();
      if (!s || seen.has(key)) continue;
      seen.add(key);
      out.push(s);
    }
  }
  return out;
}

/**
 * Locked L1–L3 shell for the final adjudicator.
 * Agreed categorical answers are copied. Disagreed ones are cleared.
 * Free text is the concatenation of the three initial answers.
 * Phase times that are not left for the adjudicator use the mean of the three.
 * Level 4 and Level 5 are omitted so the adjudicator scores them independently.
 */
export function buildAdjudicatorSeed(
  gradings: unknown[],
  openPaths: string[],
): Record<string, unknown> {
  const usable = gradings.filter((g) => g && typeof g === "object") as Record<string, unknown>[];
  const base = usable[0] ? structuredClone(usable[0]) : {};
  delete (base as any).level4;
  delete (base as any).level5;

  const text = new Set<string>();
  const categorical = new Set<string>();
  const times = new Set<string>();
  for (const g of usable) collectPaths(g, "", text, categorical, times);

  const editable = adjudicatorEditablePaths(openPaths);

  for (const path of categorical) {
    const raws = usable.map((g) => getCategoricalRaw(g, path));
    const tokens = raws.map((v) => compareTokenForPath(path, v));
    const agreed =
      tokens.length === usable.length &&
      tokens.every((t) => t != null && t === tokens[0]);
    if (agreed) setCategoricalRaw(base, path, raws[0]);
    else if (editable.has(path)) setCategoricalRaw(base, path, null);
  }

  for (const path of text) {
    setCategoricalRaw(base, path, concatTexts(usable, path));
  }

  for (const path of times) {
    const mean = meanTime(usable, path);
    if (mean) setCategoricalRaw(base, path, mean);
  }

  const names = mergeMissedInstrumentNames(usable);
  setCategoricalRaw(base, "level1.missedInstruments", names.length > 0 ? names : [""]);
  if (!editable.has("level1.missedInstrumentsCount")) {
    setCategoricalRaw(base, "level1.missedInstrumentsCount", names.length);
  }

  const phases = unionStrings(usable, "level2.missedPhases");
  setCategoricalRaw(base, "level2.missedPhases", phases.length > 0 ? phases : [""]);

  return base;
}

/**
 * Follow-up error types are cleared when the adjudicator rules the parent Correct.
 * That is a completed ruling: Correct is the form default, and the error-type
 * control is not on the form in that case. An empty error type must not be
 * treated as "not yet adjudicated".
 */
function followUpClearedByCorrectParent(doc: unknown, fieldPath: string): boolean {
  let parentPath: string | null = null;
  if (fieldPath.endsWith(".incorrectReason")) {
    parentPath = fieldPath.replace(/\.incorrectReason$/, ".correct");
  } else if (fieldPath.endsWith(".phaseErrorType")) {
    parentPath = fieldPath.replace(/\.phaseErrorType$/, ".contentCorrect");
  }
  if (!parentPath) return false;
  return compareTokenForPath(parentPath, getCategoricalRaw(doc, parentPath)) === "true";
}

/** Comparable token for an open discrepancy after the adjudicator's answers are applied. */
export function settledDiscrepancyToken(doc: unknown, fieldPath: string): string | null {
  const direct = compareTokenForPath(fieldPath, getCategoricalRaw(doc, fieldPath));
  if (direct != null) return direct;
  if (followUpClearedByCorrectParent(doc, fieldPath)) return "not_applicable";
  return null;
}

export function adjudicationBlockerMessage(fieldPath: string): string {
  const structure = /^level1\.(structures|instruments)\.(\d+)\.incorrectReason$/.exec(fieldPath);
  if (structure) {
    const kind = structure[1] === "structures" ? "结构" : "器械";
    const n = Number(structure[2]) + 1;
    return `Level 1 第 ${n} 条${kind}的错误类型尚未裁定。判为 Correct 即完成裁定；判为 Incorrect 时请选择 hallucination 或 misrecognition。`;
  }
  const phase = /^level2\.phases\.(\d+)\.phaseErrorType$/.exec(fieldPath);
  if (phase) {
    const n = Number(phase[1]) + 1;
    return `Level 2 第 ${n} 个阶段的内容错误类型尚未裁定。内容判为 Correct 即完成裁定；判为 Incorrect 时请选择 hallucination 或 misrecognition。`;
  }
  return `${describeCategoricalPath(fieldPath)} 尚未裁定`;
}

/** Recompute stored Level-1 tallies after the adjudicator's answers are overlaid. */
export function refreshLevel1ItemAggregates(grading: any): void {
  if (!grading?.level1 || typeof grading.level1 !== "object") return;
  const l1 = grading.level1;
  const tally = (items: any[]) => {
    let correct = 0;
    let wrong = 0;
    let hall = 0;
    let mis = 0;
    for (const it of items) {
      const ok = it?.correct === true || it?.correct === "correct";
      const bad = it?.correct === false || it?.correct === "incorrect";
      if (ok) correct += 1;
      else if (bad) {
        wrong += 1;
        const r = it?.incorrectReason;
        if (String(r).includes("hallucination")) hall += 1;
        else if (String(r).includes("misrecognition")) mis += 1;
      }
    }
    return { correct, wrong, hall, mis, total: correct + wrong };
  };
  if (Array.isArray(l1.structures)) {
    const t = tally(l1.structures);
    l1.structureCorrectCount = t.correct;
    l1.wrongStructuresCount = t.wrong;
    l1.structureTotalCount = t.total;
    l1.structureHallucinationAbsentCount = t.hall;
    l1.structureMisrecognitionPresentCount = t.mis;
    l1.structurePrecision = t.total > 0 ? t.correct / t.total : null;
    l1.structureHallucinationRate = t.total > 0 ? t.hall / t.total : null;
    l1.structureMisrecognitionRate = t.total > 0 ? t.mis / t.total : null;
  }
  if (Array.isArray(l1.instruments)) {
    const t = tally(l1.instruments);
    const missed = Array.isArray(l1.missedInstruments)
      ? l1.missedInstruments.filter((x: unknown) => String(x ?? "").trim()).length
      : Number(l1.missedInstrumentsCount) || 0;
    l1.instrumentCorrectCount = t.correct;
    l1.wrongInstrumentsCount = t.wrong;
    l1.instrumentTotalCount = t.total;
    l1.instrumentHallucinationAbsentCount = t.hall;
    l1.instrumentMisrecognitionPresentCount = t.mis;
    l1.missedInstrumentsCount = missed;
    l1.instrumentPrecision = t.total > 0 ? t.correct / t.total : null;
    l1.instrumentHallucinationRate = t.total > 0 ? t.hall / t.total : null;
    l1.instrumentMisrecognitionRate = t.total > 0 ? t.mis / t.total : null;
    const recallDen = t.correct + missed;
    l1.instrumentRecall = recallDen > 0 ? t.correct / recallDen : null;
    const p = l1.instrumentPrecision;
    const r = l1.instrumentRecall;
    l1.instrumentF1 = p != null && r != null && p + r > 0 ? (2 * p * r) / (p + r) : null;
  }
}
