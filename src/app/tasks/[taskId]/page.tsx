"use client";

import { useEffect, useMemo, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { useForm } from "react-hook-form";
import type { AiParsedData } from "@/lib/aiOutputParser";
import {
  buildDefaultGradingForm,
  buildGradingPayload,
  clearGradingDraft,
  getGradingIncompleteFields,
  getGradingIncompleteMessages,
  hydrateGradingForm,
  loadGradingDraft,
  saveGradingDraft,
  scrollToGradingField,
  type GradingForm,
} from "@/lib/gradingForm";
import { GradingFormPanel } from "@/components/grading/GradingFormPanel";
import { PriorAlignedForm } from "@/components/grading/PriorAlignedForm";
import { disagreePathSet } from "@/components/grading/PriorCategoricalColumn";
import { useConsensusRowAlign } from "@/components/grading/useConsensusRowAlign";
import {
  describeCategoricalPath,
  extractCategoricalFields,
  relatedDiscrepancyPaths,
  type CategoricalDisagreement,
} from "@/lib/categoricalFields";

type PriorGrader = {
  expertId: string;
  name: string;
  graderSlot: number;
  gradingData: unknown;
};

type TaskDetail = {
  taskAssignmentId: string;
  aiOutputId?: string;
  status: "PENDING" | "COMPLETED";
  graderSlot?: number;
  /** Position in this grading round by who submitted first (1/2/3). */
  graderRoundSlot?: number;
  expert: { expertId: string; name: string };
  regradeNote?: string | null;
  regradeRequestedAt?: string | null;
  aiOutput: {
    videoOutputId: string;
    rawText: string;
    parsedData: AiParsedData;
  };
  gradingResult: any | null;
  consensus?: {
    isTiebreaker: boolean;
    graderSlot: number;
    priorGraders: PriorGrader[];
    disagreements: CategoricalDisagreement[];
    priorStatus?: Array<{
      graderSlot: number;
      expertId: string | null;
      name: string | null;
      status: string | null;
    }>;
  };
  openDiscrepancies?: Array<{ fieldPath: string; fieldLabel: string }>;
};

const EMPTY_PARSED: AiParsedData = {
  level1: {
    procedureType: "",
    structures: [],
    totalStructures: null,
    instruments: [],
    totalInstruments: null,
    spatialPositioning: "",
  },
  level2: {
    phases: [],
    totalPhases: null,
    missedStepsEvaluation: "",
    aiMissedPhasesCount: null,
  },
  level3: { nextActionPrediction: "", clinicalRationale: "", surgeryCompleted: null },
  level4: { dimensions: [] },
  level5: { report: "" },
};

export default function TaskGradingPage() {
  const router = useRouter();
  const params = useParams<{ taskId: string }>();
  const taskId = params.taskId;

  const [task, setTask] = useState<TaskDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [expertId, setExpertId] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [selectedDisc, setSelectedDisc] = useState<Set<string>>(new Set());

  const parsed = useMemo(
    () => task?.aiOutput?.parsedData ?? EMPTY_PARSED,
    [task],
  );

  const defaultValues = useMemo(
    () => buildDefaultGradingForm(parsed),
    [parsed],
  );

  const { register, handleSubmit, reset, watch, setValue } = useForm<GradingForm>({
    defaultValues,
    mode: "onChange",
    shouldUnregister: false,
  });

  const watchedValues = watch();
  const incomplete = useMemo(
    () => getGradingIncompleteMessages(watchedValues, parsed),
    [watchedValues, parsed],
  );
  const formComplete = incomplete.length === 0;

  // Initial graders score independently. Only the designated adjudicator
  // sees the other forms, on the final-review page.
  const isTiebreaker = false;
  const disagreements = task?.consensus?.disagreements ?? [];
  const priorGraders = task?.consensus?.priorGraders ?? [];
  const highlightPaths = useMemo(() => {
    const s = disagreePathSet(disagreements);
    for (const d of disagreements) {
      for (const p of relatedDiscrepancyPaths(d.path)) s.add(p);
    }
    for (const d of task?.openDiscrepancies ?? []) {
      for (const p of relatedDiscrepancyPaths(d.fieldPath)) {
        s.add(p);
      }
    }
    return s;
  }, [disagreements, task?.openDiscrepancies]);

  /** Labels carry the structure / instrument names, so prefer a grader's data. */
  const priorFieldLabels = useMemo(() => {
    const m = new Map<string, string>();
    for (const g of priorGraders) {
      for (const f of extractCategoricalFields(g.gradingData)) {
        m.set(f.path, f.label);
      }
    }
    return m;
  }, [priorGraders]);

  function labelForPath(path: string): string {
    return (
      disagreements.find((d) => d.path === path)?.label ??
      task?.openDiscrepancies?.find((d) => d.fieldPath === path)?.fieldLabel ??
      priorFieldLabels.get(path) ??
      describeCategoricalPath(path)
    );
  }

  async function toggleDiscSolvePaths(paths: string[]) {
    if (!task || !expertId || paths.length === 0) return;
    const anyOn = paths.some((p) => selectedDisc.has(p));
    const turningOn = !anyOn;
    const targets = turningOn
      ? paths.filter((p) => !selectedDisc.has(p))
      : paths.filter((p) => selectedDisc.has(p));
    if (targets.length === 0) return;

    setSelectedDisc((prev) => {
      const next = new Set(prev);
      for (const p of targets) {
        if (turningOn) next.add(p);
        else next.delete(p);
      }
      return next;
    });

    try {
      const res = await fetch("/api/discrepancies", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          expertId,
          videoOutputId: task.aiOutput.videoOutputId,
          action: turningOn ? "create" : "cancel",
          fields: targets.map((path) => ({ path, label: labelForPath(path) })),
        }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        alert(data?.error || "discrepancy solve 更新失败");
        setSelectedDisc((prev) => {
          const next = new Set(prev);
          for (const p of targets) {
            if (turningOn) next.delete(p);
            else next.add(p);
          }
          return next;
        });
      }
    } catch (err) {
      alert(err instanceof Error ? err.message : String(err));
      setSelectedDisc((prev) => {
        const next = new Set(prev);
        for (const p of targets) {
          if (turningOn) next.delete(p);
          else next.add(p);
        }
        return next;
      });
    }
  }

  useEffect(() => {
    const id = localStorage.getItem("expertId");
    if (!id) {
      router.push("/login");
      return;
    }
    setExpertId(id);
    if (!taskId) return;

    setLoading(true);
    fetch(`/api/tasks/${taskId}?expertId=${encodeURIComponent(id)}`)
      .then((r) => r.json())
      .then((data) => {
        if (data?.graderSlot === 4 && data?.aiOutputId) {
          router.push(`/adjudicate/${data.aiOutputId}`);
          return;
        }
        setTask(data);
        const open = Array.isArray(data.openDiscrepancies)
          ? data.openDiscrepancies.map(
              (d: { fieldPath: string }) => d.fieldPath,
            )
          : [];
        setSelectedDisc(new Set(open));
      })
      .finally(() => setLoading(false));
  }, [router, taskId]);

  useEffect(() => {
    if (!task || !expertId || !taskId) return;

    if (task.gradingResult) {
      reset(hydrateGradingForm(parsed, task.gradingResult), {
        keepDefaultValues: false,
      });
      return;
    }

    if (task.regradeRequestedAt) {
      const clearedKey = `gradingDraftCleared:${expertId}:${taskId}:${task.regradeRequestedAt}`;
      if (!localStorage.getItem(clearedKey)) {
        clearGradingDraft(expertId, taskId);
        localStorage.setItem(clearedKey, "1");
        reset(buildDefaultGradingForm(parsed), { keepDefaultValues: false });
        return;
      }
    }

    const draft = loadGradingDraft(expertId, taskId);
    if (draft) {
      reset(hydrateGradingForm(parsed, draft), { keepDefaultValues: false });
    } else {
      reset(buildDefaultGradingForm(parsed), { keepDefaultValues: false });
    }
  }, [task, parsed, reset, expertId, taskId]);

  useEffect(() => {
    if (!task || !expertId || !taskId) return;
    if (task.status === "COMPLETED") return;

    const sub = watch((values) => {
      saveGradingDraft(expertId, taskId, values as GradingForm);
    });
    return () => sub.unsubscribe();
  }, [watch, task, expertId, taskId]);

  const completed = task?.status === "COMPLETED";
  const canSubmit = parsed.level2.phases.length > 0;

  async function onSubmit(values: GradingForm) {
    setSubmitError(null);
    if (!taskId) return;
    const id = localStorage.getItem("expertId");
    if (!id) {
      setSubmitError("未登录，请重新登录");
      return;
    }

    const missing = getGradingIncompleteFields(values, parsed);
    if (missing.length > 0) {
      setSubmitError(`还有 ${missing.length} 项未填完，请补全后再提交`);
      requestAnimationFrame(() => scrollToGradingField(missing[0].id));
      return;
    }

    setSubmitting(true);
    try {
      const gradingData = buildGradingPayload(values, parsed);
      const res = await fetch(`/api/tasks/${taskId}/grade`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          expertId: id,
          gradingData,
          discrepancySolvePaths: isTiebreaker ? Array.from(selectedDisc) : [],
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setSubmitError(data?.error || `提交失败（${res.status}）`);
        return;
      }
      clearGradingDraft(id, taskId);
      router.push("/dashboard");
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  }

  function onInvalid() {
    setSubmitError("还有未填完的必填项，已跳转到第一项并用红色标出");
  }

  const g1 = priorGraders[0];
  const g2 = priorGraders[1];

  useConsensusRowAlign(
    Boolean(isTiebreaker && g1 && g2 && !loading && task),
    "[data-consensus-align-root]",
    [highlightPaths.size],
  );

  if (loading || !task) {
    return (
      <main className="app-shell">
        <div className="app-shell-inner muted">正在加载评分表…</div>
      </main>
    );
  }

  const formPanel = (
    <GradingFormPanel
      parsed={parsed}
      register={register}
      watch={watch}
      setValue={setValue}
      handleSubmit={handleSubmit}
      onSubmit={onSubmit}
      onInvalid={onInvalid}
      errors={{}}
      isValid={formComplete}
      incompleteMessages={incomplete}
      completed={completed}
      canSubmit={canSubmit}
      submitting={submitting}
      formTitle={
        isTiebreaker
          ? `Grader ${task.graderRoundSlot ?? 3} · ${task.expert.expertId} (you)`
          : undefined
      }
      domPrefix={isTiebreaker ? "g3" : ""}
      hideLiveMetrics={isTiebreaker}
      highlightPaths={isTiebreaker ? highlightPaths : undefined}
      discrepancySolvePaths={isTiebreaker ? selectedDisc : undefined}
      showDiscrepancySolve={isTiebreaker && !completed}
      onToggleDiscrepancySolve={
        isTiebreaker
          ? (pathOrPaths) => {
              void toggleDiscSolvePaths(
                Array.isArray(pathOrPaths) ? pathOrPaths : [pathOrPaths],
              );
            }
          : undefined
      }
    />
  );

  return (
    <main className="app-shell">
      <div
        className="app-shell-inner"
        style={{ maxWidth: isTiebreaker ? 1680 : undefined }}
      >
        <div className="brand-mark">Oral Surgical Grading</div>
        <div className="page-header-row">
          <div>
            <h1 className="page-title">
              评分 · {task.aiOutput.videoOutputId}
              <span className="muted" style={{ fontSize: 16, fontWeight: 500 }}>
                {" "}
                · 初评 {task.graderRoundSlot ?? task.graderSlot ?? "?"}/3
              </span>
            </h1>
            <p className="page-lead" style={{ marginBottom: 12 }}>
              {completed
                ? "本任务已提交，以下内容只读保留。"
                : isTiebreaker
                  ? "三位评分表并排对照。前两位（本轮先提交的两位）答案不同的题会以粉色标出；只有你作为本轮第三位打分者可以点 discrepancy solve。点选后三位评分者的 Dashboard 会立即显示该题。Level 2 起止时间若任意两人相差超过 3 秒会自动进入 discrepancy。未标记项提交时按 2:1 多数决。"
                  : "Answers are saved on this device. Score Level 1–3 and Level 5 against the AI output. Level 4 hides the AI score — score independently. Level 5 shows the AI operative report, then a 6-dimension weighted rubric (max 100) with optional critical auto-fail. After a regrade or a new AI upload, the first two graders this round score independently; the third grader sees the side-by-side forms and discrepancy solve."}
            </p>
          </div>
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => router.push("/dashboard")}
          >
            返回
          </button>
        </div>

        {!completed && task.regradeRequestedAt ? (
          <div className="notice notice-warn">
            <strong>Admin 要求重评。</strong>
            {task.regradeNote ? ` ${task.regradeNote}` : " 请重新认真填写后提交。"}
          </div>
        ) : null}

        {completed ? (
          <div className="notice notice-ok">已提交评分（刷新后仍会保留）</div>
        ) : null}

        {!canSubmit ? (
          <div className="notice notice-info">
            Level 2 phases 未解析出来。请在 Admin 重新上传该视频 AI 文本。
          </div>
        ) : null}

        {isTiebreaker && selectedDisc.size > 0 ? (
          <div className="notice notice-info">
            已标记 {selectedDisc.size} 项 discrepancy solve（提交时登记，不做 2:1 多数决）
          </div>
        ) : null}

        {submitError ? <div className="notice notice-danger">{submitError}</div> : null}

        {isTiebreaker && g1 && g2 ? (
          <div
            data-consensus-align-root
            style={{
              display: "grid",
              gridTemplateColumns: "minmax(280px, 1fr) minmax(280px, 1fr) minmax(320px, 1.15fr)",
              gap: 12,
              alignItems: "start",
              overflowX: "auto",
            }}
          >
            <PriorAlignedForm
              title={`Grader 1 · ${g1.expertId} (${g1.name})`}
              parsed={parsed}
              gradingData={g1.gradingData}
              highlightPaths={highlightPaths}
              domPrefix="g1"
            />
            <PriorAlignedForm
              title={`Grader 2 · ${g2.expertId} (${g2.name})`}
              parsed={parsed}
              gradingData={g2.gradingData}
              highlightPaths={highlightPaths}
              domPrefix="g2"
            />
            <div>{formPanel}</div>
          </div>
        ) : (
          formPanel
        )}
      </div>
    </main>
  );
}
