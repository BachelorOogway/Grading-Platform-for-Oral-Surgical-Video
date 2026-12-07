"use client";

import { useEffect, useMemo, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { useForm } from "react-hook-form";
import type { AiParsedData } from "@/lib/aiOutputParser";
import {
  getGradingIncompleteFields,
  hydrateGradingForm,
  type GradingForm,
} from "@/lib/gradingForm";
import { GradingFormPanel } from "@/components/grading/GradingFormPanel";
import { PriorAlignedForm } from "@/components/grading/PriorAlignedForm";
import { setCategoricalRaw } from "@/lib/categoricalFields";

type GraderCol = {
  graderSlot: number;
  expertId: string;
  name: string;
  gradingData: unknown;
};

type Detail = {
  videoOutputId: string;
  parsedData: AiParsedData;
  highlightPaths: string[];
  blankPaths: string[];
  seed: unknown;
  alreadySubmitted: boolean;
  graders: GraderCol[];
  openItems: Array<{ fieldPath: string; fieldLabel: string }>;
};

function FinalColumn({
  parsed,
  seed,
  blankPaths,
  highlightPaths,
  alreadySubmitted,
  submitBlockers,
  onSubmit,
}: {
  parsed: AiParsedData;
  seed: unknown;
  blankPaths: string[];
  highlightPaths: Set<string>;
  alreadySubmitted: boolean;
  submitBlockers: string[];
  onSubmit: (values: GradingForm) => Promise<void>;
}) {
  const defaults = useMemo(() => {
    const form = hydrateGradingForm(parsed, seed);
    for (const path of blankPaths) setCategoricalRaw(form, path, "");
    return form;
  }, [parsed, seed, blankPaths]);

  const { register, handleSubmit, watch, setValue, getValues } = useForm<GradingForm>({
    defaultValues: defaults,
    mode: "onChange",
  });
  const [submitting, setSubmitting] = useState(false);

  return (
    <GradingFormPanel
      parsed={parsed}
      register={register}
      watch={watch}
      setValue={setValue}
      handleSubmit={handleSubmit}
      errors={{}}
      isValid
      completed={alreadySubmitted}
      canSubmit={!alreadySubmitted}
      submitting={submitting}
      formTitle="终评者 · 裁定分歧并独立完成 Level 4 / Level 5"
      highlightPaths={highlightPaths}
      lockToHighlights
      domPrefix="final"
      submitBlockers={submitBlockers}
      onSubmit={async (values) => {
        const missing = getGradingIncompleteFields(values, parsed);
        if (missing.length > 0) return;
        setSubmitting(true);
        try {
          await onSubmit(getValues());
        } finally {
          setSubmitting(false);
        }
      }}
    />
  );
}

export default function AdjudicatePage() {
  const router = useRouter();
  const params = useParams<{ aiOutputId: string }>();
  const aiOutputId = params.aiOutputId;
  const [detail, setDetail] = useState<Detail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [submitBlockers, setSubmitBlockers] = useState<string[]>([]);
  const [info, setInfo] = useState<string | null>(null);

  useEffect(() => {
    const expertId = localStorage.getItem("expertId");
    if (!expertId) {
      router.push("/login");
      return;
    }
    let cancelled = false;
    (async () => {
      const res = await fetch(
        `/api/adjudicate/${aiOutputId}?expertId=${encodeURIComponent(expertId)}`,
      );
      const data = await res.json().catch(() => ({}));
      if (cancelled) return;
      if (!res.ok) {
        setError(data?.error || "无法打开终评");
        return;
      }
      setDetail(data);
    })();
    return () => {
      cancelled = true;
    };
  }, [aiOutputId, router]);

  async function onSubmit(values: GradingForm) {
    const expertId = localStorage.getItem("expertId");
    setSubmitBlockers([]);
    const res = await fetch(`/api/adjudicate/${aiOutputId}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ expertId, formValues: values }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const reasons = Array.isArray(data?.reasons)
        ? data.reasons.map((item: unknown) => String(item)).filter(Boolean)
        : [];
      setSubmitBlockers(reasons.length > 0 ? reasons : [data?.error || "提交失败"]);
      return;
    }
    setInfo("终评已保存。Level 1–3 的统计将只使用这份结果。");
    setTimeout(() => router.push("/dashboard?discSubmitted=1"), 700);
  }

  if (!detail) {
    return (
      <main className="app-shell">
        <div className="app-shell-inner muted">{error || "正在打开终评…"}</div>
      </main>
    );
  }

  const highlight = new Set(detail.highlightPaths);
  const cols = [1, 2, 3].map((slot) => detail.graders.find((g) => g.graderSlot === slot));

  return (
    <main className="app-shell">
      <div className="app-shell-inner" style={{ maxWidth: 2200 }}>
        <div className="brand-mark">Oral Surgical Grading</div>
        <div className="page-header-row">
          <div>
            <h1 className="page-title">终评 · {detail.videoOutputId}</h1>
            <p className="page-lead">
              左侧三列为初评者原文，只读。粉色是他们之间触发 discrepancy 的位置，只有这些位置以及 Level 4、Level 5 可以在最右列修改。其余字段已填入三人一致的结果；文字题默认是三人填写内容的合并。
            </p>
          </div>
          <button type="button" className="btn btn-ghost" onClick={() => router.push("/dashboard")}>
            返回
          </button>
        </div>
        {info ? <div className="notice notice-ok">{info}</div> : null}
        {detail.openItems.length === 0 ? (
          <div className="notice">本题没有未解决的选择题分歧。请独立完成 Level 4 与 Level 5 后提交。</div>
        ) : (
          <div className="notice" style={{ background: "#fce7f3", border: "1px solid #f9a8d4" }}>
            {detail.openItems.length} 处分歧需要裁定。
          </div>
        )}
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "minmax(260px,1fr) minmax(260px,1fr) minmax(260px,1fr) minmax(300px,1.15fr)",
            gap: 12,
            alignItems: "start",
            overflowX: "auto",
          }}
        >
          {cols.map((g, i) =>
            g ? (
              <PriorAlignedForm
                key={g.graderSlot}
                title={`初评 ${i + 1} · ${g.expertId} (${g.name})`}
                parsed={detail.parsedData}
                gradingData={g.gradingData}
                highlightPaths={highlight}
                domPrefix={`g${g.graderSlot}`}
              />
            ) : (
              <div key={`empty-${i}`} className="section-block muted">
                初评 {i + 1} 未完成
              </div>
            ),
          )}
          <FinalColumn
            parsed={detail.parsedData}
            seed={detail.seed}
            blankPaths={detail.blankPaths}
            highlightPaths={highlight}
            alreadySubmitted={detail.alreadySubmitted}
            submitBlockers={submitBlockers}
            onSubmit={onSubmit}
          />
        </div>
      </div>
    </main>
  );
}
