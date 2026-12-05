import { parseJsonSafe } from "./json";
import { computeLevel2TemporalMetrics } from "./temporalMetrics";

/**
 * Pooled (micro-averaged) global metrics for Level 1 and Level 2.
 * Counts are summed over every expert form first, then divided —
 * so videos with more items/phases carry proportionally more weight.
 */

export type Level1PooledMetrics = {
  formCount: number;

  structureCorrect: number;
  structureTotal: number;
  structureHallucination: number;
  structureMisrecognition: number;
  /** Σ correct / Σ (correct + incorrect) */
  structurePrecision: number | null;
  structureHallucinationRate: number | null;
  structureMisrecognitionRate: number | null;

  instrumentCorrect: number;
  instrumentTotal: number;
  instrumentMissed: number;
  instrumentHallucination: number;
  instrumentMisrecognition: number;
  /** Σ correct / Σ (correct + incorrect) */
  instrumentPrecision: number | null;
  /** Σ correct / Σ (correct + missed) */
  instrumentRecall: number | null;
  /** 2PR / (P + R) on the pooled precision and recall */
  instrumentF1: number | null;
  instrumentHallucinationRate: number | null;
  instrumentMisrecognitionRate: number | null;
};

export type Level2PooledMetrics = {
  formCount: number;
  /** Σ phases over all forms */
  phaseTotal: number;
  /** Phases with a computable IoU */
  iouPhaseCount: number;
  /** Mean IoU over all pooled phases with a valid IoU */
  meanTemporalIoU: number | null;
  /** mAP over IoU thresholds 0.50:0.05:0.95, denominator = all pooled phases */
  mapAtIoU: number | null;

  contentCorrect: number;
  contentHallucination: number;
  contentMisrecognition: number;
  /** Σ content-correct phases / Σ phases */
  contentAccuracy: number | null;
  contentHallucinationRate: number | null;
  contentMisrecognitionRate: number | null;

  segmentationCorrect: number;
  /** Σ segmentation-correct phases / Σ phases */
  segmentationCorrectRate: number | null;
};

export type PooledGlobalMetrics = {
  level1: Level1PooledMetrics;
  level2: Level2PooledMetrics;
};

function asObject(raw: unknown): any {
  if (typeof raw === "string") return parseJsonSafe(raw, {}) ?? {};
  if (raw && typeof raw === "object") return raw;
  return {};
}

function ratio(num: number, den: number): number | null {
  return den > 0 ? num / den : null;
}

function finiteOr(raw: unknown, fallback: number): number {
  if (raw === undefined || raw === null || raw === "") return fallback;
  const n = Number(raw);
  return Number.isFinite(n) ? n : fallback;
}

function isHallucinationReason(reason: unknown): boolean {
  return (
    reason === "hallucination_absent" ||
    reason === "seg_correct_hallucination_absent" ||
    reason === "seg_incorrect_hallucination_absent"
  );
}

function isMisrecognitionReason(reason: unknown): boolean {
  return (
    reason === "misrecognition_present" ||
    reason === "seg_correct_misrecognition_present" ||
    reason === "seg_incorrect_misrecognition_present"
  );
}

function isCorrect(v: unknown): boolean {
  return v === true || v === "correct";
}

function isIncorrect(v: unknown): boolean {
  return v === false || v === "incorrect";
}

type ItemCounts = {
  correct: number;
  total: number;
  hallucination: number;
  misrecognition: number;
};

/** Counts for one structure/instrument list; prefers stored counts. */
function itemCounts(
  items: unknown,
  stored: {
    correct: unknown;
    total: unknown;
    hallucination: unknown;
    misrecognition: unknown;
  },
): ItemCounts {
  const list: any[] = Array.isArray(items) ? items : [];
  let correct = 0;
  let wrong = 0;
  let halluc = 0;
  let misrecog = 0;
  for (const s of list) {
    if (isCorrect(s?.correct)) correct += 1;
    else if (isIncorrect(s?.correct)) {
      wrong += 1;
      if (isHallucinationReason(s?.incorrectReason)) halluc += 1;
      else if (isMisrecognitionReason(s?.incorrectReason)) misrecog += 1;
    }
  }
  const c = finiteOr(stored.correct, correct);
  return {
    correct: c,
    total: finiteOr(stored.total, c + wrong),
    hallucination: finiteOr(stored.hallucination, halluc),
    misrecognition: finiteOr(stored.misrecognition, misrecog),
  };
}

function missedInstrumentCount(l1: any): number {
  const list = l1?.missedInstruments;
  if (Array.isArray(list)) {
    return list
      .map((x: unknown) => String(x ?? "").trim())
      .filter(Boolean).length;
  }
  return finiteOr(l1?.missedInstrumentsCount, 0);
}

export function computeLevel1PooledMetrics(
  gradingRows: unknown[],
): Level1PooledMetrics {
  let sCorrect = 0;
  let sTotal = 0;
  let sHall = 0;
  let sMis = 0;
  let iCorrect = 0;
  let iTotal = 0;
  let iMissed = 0;
  let iHall = 0;
  let iMis = 0;

  for (const raw of gradingRows) {
    const l1 = asObject(raw).level1 ?? {};
    const s = itemCounts(l1.structures, {
      correct: l1.structureCorrectCount,
      total: l1.structureTotalCount,
      hallucination: l1.structureHallucinationAbsentCount,
      misrecognition: l1.structureMisrecognitionPresentCount,
    });
    const i = itemCounts(l1.instruments, {
      correct: l1.instrumentCorrectCount,
      total: l1.instrumentTotalCount,
      hallucination: l1.instrumentHallucinationAbsentCount,
      misrecognition: l1.instrumentMisrecognitionPresentCount,
    });
    sCorrect += s.correct;
    sTotal += s.total;
    sHall += s.hallucination;
    sMis += s.misrecognition;
    iCorrect += i.correct;
    iTotal += i.total;
    iHall += i.hallucination;
    iMis += i.misrecognition;
    iMissed += missedInstrumentCount(l1);
  }

  const instrumentPrecision = ratio(iCorrect, iTotal);
  const instrumentRecall = ratio(iCorrect, iCorrect + iMissed);
  const instrumentF1 =
    instrumentPrecision != null &&
    instrumentRecall != null &&
    instrumentPrecision + instrumentRecall > 0
      ? (2 * instrumentPrecision * instrumentRecall) /
        (instrumentPrecision + instrumentRecall)
      : null;

  return {
    formCount: gradingRows.length,
    structureCorrect: sCorrect,
    structureTotal: sTotal,
    structureHallucination: sHall,
    structureMisrecognition: sMis,
    structurePrecision: ratio(sCorrect, sTotal),
    structureHallucinationRate: ratio(sHall, sTotal),
    structureMisrecognitionRate: ratio(sMis, sTotal),
    instrumentCorrect: iCorrect,
    instrumentTotal: iTotal,
    instrumentMissed: iMissed,
    instrumentHallucination: iHall,
    instrumentMisrecognition: iMis,
    instrumentPrecision,
    instrumentRecall,
    instrumentF1,
    instrumentHallucinationRate: ratio(iHall, iTotal),
    instrumentMisrecognitionRate: ratio(iMis, iTotal),
  };
}

export function computeLevel2PooledMetrics(
  gradingRows: unknown[],
): Level2PooledMetrics {
  const ious: Array<number | null> = [];
  let phaseTotal = 0;
  let contentCorrect = 0;
  let contentHall = 0;
  let contentMis = 0;
  let segCorrect = 0;

  for (const raw of gradingRows) {
    const l2 = asObject(raw).level2 ?? {};
    const phases: any[] = Array.isArray(l2.phases) ? l2.phases : [];
    phaseTotal += phases.length;

    const temporal = computeLevel2TemporalMetrics(
      phases.map((p) => ({
        aiStartTime: String(p?.aiStartTime ?? ""),
        aiEndTime: String(p?.aiEndTime ?? ""),
        trueStartTime: String(p?.trueStartTime ?? ""),
        trueEndTime: String(p?.trueEndTime ?? ""),
      })),
    );
    ious.push(...temporal.perPhaseIoU);

    for (const p of phases) {
      if (isCorrect(p?.segmentationCorrect)) segCorrect += 1;
      if (isCorrect(p?.contentCorrect)) {
        contentCorrect += 1;
        continue;
      }
      const err = p?.phaseErrorType;
      if (isHallucinationReason(err)) contentHall += 1;
      else if (isMisrecognitionReason(err)) contentMis += 1;
    }
  }

  const valid = ious.filter((x): x is number => x != null);
  const meanTemporalIoU =
    valid.length > 0 ? valid.reduce((a, b) => a + b, 0) / valid.length : null;

  let mapAtIoU: number | null = null;
  if (ious.length > 0) {
    const precisions: number[] = [];
    for (let t = 50; t <= 95; t += 5) {
      const thr = t / 100;
      const tp = ious.filter((v) => v != null && v >= thr).length;
      precisions.push(tp / ious.length);
    }
    mapAtIoU = precisions.reduce((a, b) => a + b, 0) / precisions.length;
  }

  return {
    formCount: gradingRows.length,
    phaseTotal,
    iouPhaseCount: valid.length,
    meanTemporalIoU,
    mapAtIoU,
    contentCorrect,
    contentHallucination: contentHall,
    contentMisrecognition: contentMis,
    contentAccuracy: ratio(contentCorrect, phaseTotal),
    contentHallucinationRate: ratio(contentHall, phaseTotal),
    contentMisrecognitionRate: ratio(contentMis, phaseTotal),
    segmentationCorrect: segCorrect,
    segmentationCorrectRate: ratio(segCorrect, phaseTotal),
  };
}

export function computePooledGlobalMetrics(
  gradingRows: unknown[],
): PooledGlobalMetrics {
  return {
    level1: computeLevel1PooledMetrics(gradingRows),
    level2: computeLevel2PooledMetrics(gradingRows),
  };
}
