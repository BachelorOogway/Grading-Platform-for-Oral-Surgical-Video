/**
 * Level 2 temporal metrics, averaged level by level:
 *
 *   phase  →  one tIoU / AP per phase (AI interval vs the expert's interval)
 *   expert →  mean over that expert's phases on that video
 *   video  →  mean over the experts who graded the video
 *   global →  mean over videos
 *
 * "Segmentation correct" ⇒ the expert's interval IS the AI interval, so such
 * phases contribute tIoU = 1 / AP = 1 by construction.
 */
import { parseJsonSafe } from "./json";
import {
  computeLevel2TemporalMetrics,
  effectivePhaseTrueTimes,
} from "./temporalMetrics";

export type FormTemporal = {
  phaseCount: number;
  /** Mean tIoU over this expert's phases with a computable IoU */
  meanTemporalIoU: number | null;
  /** Mean AP over all of this expert's phases (= mAP@IoU) */
  mapAtIoU: number | null;
  perPhaseIoU: (number | null)[];
  perPhaseAP: number[];
};

export type ExpertVideoTemporal = {
  expertId: string;
  phaseCount: number;
  meanTemporalIoU: number | null;
  mapAtIoU: number | null;
};

export type VideoTemporal = {
  videoOutputId: string;
  expertCount: number;
  /** Mean of the experts' mean tIoU */
  meanTemporalIoU: number | null;
  /** Mean of the experts' mAP */
  mapAtIoU: number | null;
  experts: ExpertVideoTemporal[];
};

export type Level2TemporalHierarchy = {
  formCount: number;
  videoCount: number;
  /** Videos that contributed a value (≥1 expert with phases) */
  videoWithValueCount: number;
  /** Mean over videos of the video-level mean tIoU */
  meanTemporalIoU: number | null;
  /** Mean over videos of the video-level mAP */
  mapAtIoU: number | null;
  videos: VideoTemporal[];
};

function mean(values: Array<number | null | undefined>): number | null {
  const v = values.filter(
    (x): x is number => typeof x === "number" && Number.isFinite(x),
  );
  if (v.length === 0) return null;
  return v.reduce((a, b) => a + b, 0) / v.length;
}

function asObject(raw: unknown): Record<string, any> {
  if (typeof raw === "string") return parseJsonSafe<Record<string, any>>(raw, {});
  return raw && typeof raw === "object" ? (raw as Record<string, any>) : {};
}

/** tIoU / AP for one expert's form (one video). */
export function formTemporalFromGrading(gradingData: unknown): FormTemporal {
  const phases: any[] = Array.isArray(asObject(gradingData).level2?.phases)
    ? asObject(gradingData).level2.phases
    : [];
  const m = computeLevel2TemporalMetrics(
    phases.map((p) => {
      const ai = {
        aiStartTime: String(p?.aiStartTime ?? ""),
        aiEndTime: String(p?.aiEndTime ?? ""),
      };
      const eff = effectivePhaseTrueTimes(p, ai);
      return {
        ...ai,
        trueStartTime: eff.start,
        trueEndTime: eff.end,
      };
    }),
  );
  return {
    phaseCount: phases.length,
    meanTemporalIoU: m.meanTemporalIoU,
    mapAtIoU: m.mapAtIoU,
    perPhaseIoU: m.perPhaseIoU,
    perPhaseAP: m.perPhaseAP,
  };
}

export type TemporalRowInput = {
  videoOutputId?: string;
  expertId?: string;
  gradingData: unknown;
};

export function computeLevel2TemporalHierarchy(
  rows: TemporalRowInput[],
): Level2TemporalHierarchy {
  const byVideo = new Map<string, ExpertVideoTemporal[]>();
  rows.forEach((r, i) => {
    const vid = r.videoOutputId || `__row_${i}`;
    const f = formTemporalFromGrading(r.gradingData);
    const list = byVideo.get(vid) ?? [];
    list.push({
      expertId: r.expertId ?? "",
      phaseCount: f.phaseCount,
      meanTemporalIoU: f.meanTemporalIoU,
      mapAtIoU: f.mapAtIoU,
    });
    byVideo.set(vid, list);
  });

  const videos: VideoTemporal[] = Array.from(byVideo.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([videoOutputId, experts]) => ({
      videoOutputId,
      expertCount: experts.length,
      meanTemporalIoU: mean(experts.map((e) => e.meanTemporalIoU)),
      mapAtIoU: mean(experts.map((e) => e.mapAtIoU)),
      experts,
    }));

  return {
    formCount: rows.length,
    videoCount: videos.length,
    videoWithValueCount: videos.filter(
      (v) => v.meanTemporalIoU != null || v.mapAtIoU != null,
    ).length,
    meanTemporalIoU: mean(videos.map((v) => v.meanTemporalIoU)),
    mapAtIoU: mean(videos.map((v) => v.mapAtIoU)),
    videos,
  };
}
