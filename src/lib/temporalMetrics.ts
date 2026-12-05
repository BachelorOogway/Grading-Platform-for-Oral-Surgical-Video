/** Strict HH:MM:SS (00–23 : 00–59 : 00–59). */
export const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d):([0-5]\d)$/;

/**
 * Tidy a typed time: trim, turn full-width colons into ":", and zero-pad a
 * three-part H:M:S ("0:6:5" → "00:06:05"). Anything else is returned trimmed
 * so validation can reject it (we never guess mm:ss vs hh:mm).
 */
export function normalizeTimeInput(raw: unknown): string {
  const s = String(raw ?? "")
    .trim()
    .replace(/[：﹕꞉]/g, ":");
  const m = /^(\d{1,2}):(\d{1,2}):(\d{1,2})$/.exec(s);
  if (!m) return s;
  const pad = (x: string) => x.padStart(2, "0");
  return `${pad(m[1])}:${pad(m[2])}:${pad(m[3])}`;
}

function isCorrectChoice(v: unknown): boolean {
  return v === true || v === "correct";
}

/**
 * Times that count as the expert's "true" interval for a phase:
 * - segmentation marked correct → exactly the AI times
 * - otherwise → the expert's (normalized) entry
 */
export function effectivePhaseTrueTimes(
  phase:
    | {
        segmentationCorrect?: unknown;
        trueStartTime?: unknown;
        trueEndTime?: unknown;
      }
    | null
    | undefined,
  ai: { aiStartTime: string; aiEndTime: string },
): { start: string; end: string } {
  if (isCorrectChoice(phase?.segmentationCorrect)) {
    return { start: ai.aiStartTime, end: ai.aiEndTime };
  }
  return {
    start: normalizeTimeInput(phase?.trueStartTime),
    end: normalizeTimeInput(phase?.trueEndTime),
  };
}

/**
 * Server-side guard for a saved grading payload's Level 2 phases.
 * Returns human-readable errors (empty when everything is acceptable).
 */
export function validateLevel2PhaseTimes(level2: unknown): string[] {
  const phases = (level2 as { phases?: unknown } | null | undefined)?.phases;
  if (!Array.isArray(phases)) return [];
  const errors: string[] = [];
  phases.forEach((raw, i) => {
    const p = (raw ?? {}) as Record<string, unknown>;
    const label = `Phase ${i + 1}`;
    const start = String(p.trueStartTime ?? "");
    const end = String(p.trueEndTime ?? "");
    if (isCorrectChoice(p.segmentationCorrect)) {
      if (
        start !== String(p.aiStartTime ?? "") ||
        end !== String(p.aiEndTime ?? "")
      ) {
        errors.push(
          `${label}: segmentation is marked correct, so true times must equal the AI times`,
        );
      }
      return;
    }
    if (!TIME_RE.test(start)) {
      errors.push(`${label}: True Start must be HH:MM:SS`);
    }
    if (!TIME_RE.test(end)) {
      errors.push(`${label}: True End must be HH:MM:SS`);
    }
    if (TIME_RE.test(start) && TIME_RE.test(end)) {
      const s = timeToSeconds(start);
      const e = timeToSeconds(end);
      if (s != null && e != null && e <= s) {
        errors.push(`${label}: True End must be later than True Start`);
      }
    }
  });
  return errors;
}

/** HH:MM:SS -> seconds */
export function timeToSeconds(t: string): number | null {
  const m = /^(\d{2}):(\d{2}):(\d{2})$/.exec((t ?? "").trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  const s = Number(m[3]);
  if (min > 59 || s > 59) return null;
  return h * 3600 + min * 60 + s;
}

/**
 * Temporal IoU for one phase:
 * IoU = |A ∩ B| / |A ∪ B|
 * where A = [aiStart, aiEnd], B = [trueStart, trueEnd]
 */
export function temporalIoU(
  aiStart: string,
  aiEnd: string,
  trueStart: string,
  trueEnd: string,
): number | null {
  const a0 = timeToSeconds(aiStart);
  const a1 = timeToSeconds(aiEnd);
  const b0 = timeToSeconds(trueStart);
  const b1 = timeToSeconds(trueEnd);
  if (a0 == null || a1 == null || b0 == null || b1 == null) return null;
  if (a1 <= a0 || b1 <= b0) return 0;

  const inter = Math.max(0, Math.min(a1, b1) - Math.max(a0, b0));
  const union = a1 - a0 + (b1 - b0) - inter;
  if (union <= 0) return 0;
  return inter / union;
}

export type Level2TemporalMetrics = {
  perPhaseIoU: (number | null)[];
  /**
   * Per-phase AP: fraction of the IoU thresholds 0.50:0.05:0.95 the phase
   * reaches (IoU ≥ thr). A phase with no computable IoU scores 0.
   * mean(perPhaseAP) === mapAtIoU.
   */
  perPhaseAP: number[];
  meanTemporalIoU: number | null;
  /** mAP averaged over IoU thresholds 0.50:0.05:0.95 */
  mapAtIoU: number | null;
  thresholds: number[];
  precisionAtThreshold: (number | null)[];
};

/**
 * mAP@IoU (1:1 matched phases):
 * For each thr in {0.5, 0.55, ..., 0.95}:
 *   P(thr) = (# phases with IoU >= thr) / N
 * mAP@IoU = mean_thr P(thr)
 */
export function computeLevel2TemporalMetrics(
  phases: Array<{
    aiStartTime: string;
    aiEndTime: string;
    trueStartTime: string;
    trueEndTime: string;
  }>,
): Level2TemporalMetrics {
  const thresholds: number[] = [];
  for (let t = 50; t <= 95; t += 5) thresholds.push(t / 100);

  const perPhaseIoU = phases.map((p) =>
    temporalIoU(p.aiStartTime, p.aiEndTime, p.trueStartTime, p.trueEndTime),
  );

  const valid = perPhaseIoU.filter((x): x is number => x != null);
  const meanTemporalIoU =
    valid.length === 0 ? null : valid.reduce((a, b) => a + b, 0) / valid.length;

  const n = perPhaseIoU.length;
  const precisionAtThreshold =
    n === 0
      ? thresholds.map(() => null)
      : thresholds.map((thr) => {
          const tp = perPhaseIoU.filter((iou) => iou != null && iou >= thr).length;
          return tp / n;
        });

  const precValid = precisionAtThreshold.filter((x): x is number => x != null);
  const mapAtIoU =
    precValid.length === 0
      ? null
      : precValid.reduce((a, b) => a + b, 0) / precValid.length;

  const perPhaseAP = perPhaseIoU.map(
    (iou) =>
      iou == null ? 0 : thresholds.filter((thr) => iou >= thr).length / thresholds.length,
  );

  return {
    perPhaseIoU,
    perPhaseAP,
    meanTemporalIoU,
    mapAtIoU,
    thresholds,
    precisionAtThreshold,
  };
}

export function formatIoU(v: number | null): string {
  if (v == null || Number.isNaN(v)) return "—";
  return v.toFixed(3);
}

export type Level2ContentMetrics = {
  total: number;
  contentCorrectCount: number;
  contentHallucinationCount: number;
  contentMisrecognitionCount: number;
  contentAccuracy: number | null;
  contentHallucinationRate: number | null;
  contentMisrecognitionRate: number | null;
};

export type Level2SegmentationMetrics = {
  total: number;
  segmentationCorrectCount: number;
  /** #phases marked segmentationCorrect / N */
  segmentationCorrectRate: number | null;
};

/**
 * Content metrics over 1:1 phases:
 * accuracy = #contentCorrect / N
 * hallucination_rate = #hallucination_absent / N
 * misrecognition_rate = #misrecognition_present / N
 */
export function computeLevel2ContentMetrics(
  phases: Array<{
    contentCorrect?: string | boolean | null;
    phaseErrorType?: string | null;
  }>,
): Level2ContentMetrics {
  const total = phases.length;
  let contentCorrectCount = 0;
  let contentHallucinationCount = 0;
  let contentMisrecognitionCount = 0;

  for (const p of phases) {
    const ok = p.contentCorrect === true || p.contentCorrect === "correct";
    if (ok) {
      contentCorrectCount += 1;
      continue;
    }
    const err = String(p.phaseErrorType ?? "");
    if (
      err === "hallucination_absent" ||
      err === "seg_correct_hallucination_absent" ||
      err === "seg_incorrect_hallucination_absent"
    ) {
      contentHallucinationCount += 1;
    } else if (
      err === "misrecognition_present" ||
      err === "seg_correct_misrecognition_present" ||
      err === "seg_incorrect_misrecognition_present"
    ) {
      contentMisrecognitionCount += 1;
    }
  }

  return {
    total,
    contentCorrectCount,
    contentHallucinationCount,
    contentMisrecognitionCount,
    contentAccuracy: total > 0 ? contentCorrectCount / total : null,
    contentHallucinationRate: total > 0 ? contentHallucinationCount / total : null,
    contentMisrecognitionRate:
      total > 0 ? contentMisrecognitionCount / total : null,
  };
}

/**
 * Segmentation metrics over 1:1 phases:
 * rate = #segmentationCorrect / N
 */
export function computeLevel2SegmentationMetrics(
  phases: Array<{
    segmentationCorrect?: string | boolean | null;
  }>,
): Level2SegmentationMetrics {
  const total = phases.length;
  let segmentationCorrectCount = 0;
  for (const p of phases) {
    const ok =
      p.segmentationCorrect === true || p.segmentationCorrect === "correct";
    if (ok) segmentationCorrectCount += 1;
  }
  return {
    total,
    segmentationCorrectCount,
    segmentationCorrectRate:
      total > 0 ? segmentationCorrectCount / total : null,
  };
}
