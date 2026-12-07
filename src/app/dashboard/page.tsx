"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";

type TaskListItem = {
  taskAssignmentId: string;
  aiOutputId: string;
  videoOutputId: string;
  status: "PENDING" | "COMPLETED";
  kind: "EXCLUSIVE" | "SHARED";
  graderSlot?: number;
  graderRoundSlot?: number;
  updatedAt: string;
  regradeNote?: string | null;
  regradeRequestedAt?: string | null;
};

type ClaimableItem = {
  videoOutputId: string;
  videoNumber: number | null;
  slotsTaken?: number;
  slotsTotal?: number;
};

type FinalReview = {
  taskAssignmentId: string;
  aiOutputId: string;
  videoOutputId: string;
  openCount: number;
};

export default function DashboardPage() {
  const router = useRouter();
  const [sharedPending, setSharedPending] = useState<TaskListItem[]>([]);
  const [exclusivePending, setExclusivePending] = useState<TaskListItem[]>([]);
  const [completed, setCompleted] = useState<TaskListItem[]>([]);
  const [claimable, setClaimable] = useState<ClaimableItem[]>([]);
  const [finalReviews, setFinalReviews] = useState<FinalReview[]>([]);
  const [isFinalAdjudicator, setIsFinalAdjudicator] = useState(false);
  const [loading, setLoading] = useState(true);
  const [claimingId, setClaimingId] = useState<string | null>(null);
  const [expertId, setExpertId] = useState<string | null>(null);
  const [discSubmitNotice, setDiscSubmitNotice] = useState(false);

  const loadTasks = useCallback(async () => {
    const id = localStorage.getItem("expertId");
    if (!id) {
      router.push("/login");
      return;
    }
    setExpertId(id);

    setLoading(true);
    try {
      const res = await fetch(`/api/tasks?expertId=${encodeURIComponent(id)}`);
      const data = await res.json();
      setSharedPending(data.sharedPending ?? []);
      setExclusivePending(data.exclusivePending ?? []);
      setCompleted(data.completed ?? []);
      setClaimable(data.claimable ?? []);
      setFinalReviews(data.finalReviews ?? []);
      setIsFinalAdjudicator(Boolean(data.isFinalAdjudicator));
    } finally {
      setLoading(false);
    }
  }, [router]);

  useEffect(() => {
    loadTasks();
  }, [loadTasks]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const q = new URLSearchParams(window.location.search);
    if (q.get("discSubmitted") === "1") {
      setDiscSubmitNotice(true);
      window.history.replaceState({}, "", "/dashboard");
    }
  }, []);

  async function onClaim(videoOutputId: string) {
    const id = localStorage.getItem("expertId");
    if (!id) return;

    setClaimingId(videoOutputId);
    try {
      const res = await fetch("/api/tasks/claim", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ expertId: id, videoOutputId }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        alert(data?.error || "认领失败");
        await loadTasks();
        return;
      }
      if (data.taskAssignmentId) {
        router.push(`/tasks/${data.taskAssignmentId}`);
        return;
      }
      await loadTasks();
    } finally {
      setClaimingId(null);
    }
  }

  function renderTaskList(items: TaskListItem[], empty: string) {
    if (items.length === 0) {
      return <div className="muted">{empty}</div>;
    }
    return (
      <ul className="task-list">
        {items.map((t) => (
          <li key={t.taskAssignmentId}>
            <button
              type="button"
              className="task-btn"
              onClick={() => router.push(`/tasks/${t.taskAssignmentId}`)}
            >
              <span className="task-btn-title">{t.videoOutputId}</span>
              <span style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
                {t.regradeRequestedAt ? (
                  <span className="badge badge-warn">需重评</span>
                ) : null}
                <span className="badge">
                  {t.graderSlot === 4 ? "终评" : `初评 G${t.graderRoundSlot ?? t.graderSlot ?? "?"}/3`}
                </span>
                <span className="task-btn-meta">
                  {t.kind === "SHARED" ? "历史共享" : "认领"}
                </span>
              </span>
            </button>
          </li>
        ))}
      </ul>
    );
  }

  if (loading) {
    return (
      <main className="app-shell">
        <div className="app-shell-inner muted">正在准备您的任务…</div>
      </main>
    );
  }

  return (
    <main className="app-shell">
      <div className="app-shell-inner">
        <div className="brand-mark">Oral Surgical Grading</div>
        <div className="page-header-row">
          <div>
            <h1 className="page-title">任务面板</h1>
            <p className="page-lead">
              {expertId ? `您好，${expertId}。` : ""}
              每个视频由 3 位初评者独立评分。任意两位在现有规则下出现分歧，即交给管理员指定的终评者裁定。终评界面并列四张评分表，分歧处标粉；终评者只改这些分歧项，并独立完成 Level 4 与 Level 5。其余字段采用三人一致的结果，文字题默认合并三人的填写。Level 1–3 的统计只使用终评结果。
              {isFinalAdjudicator ? " 您是本平台的终评者。" : ""}
            </p>
          </div>
        </div>

        {discSubmitNotice ? (
          <div className="notice notice-ok" style={{ marginBottom: 12 }}>
            Submission successful
          </div>
        ) : null}

        {isFinalAdjudicator && finalReviews.length > 0 ? (
          <section className="section-block" style={{ borderColor: "#f9a8d4" }}>
            <h2 className="section-title">终评 · 待裁定</h2>
            <p className="page-lead" style={{ fontSize: 13, marginBottom: 12 }}>
              三名初评者都已完成的视频。打开后对照三人答案，裁定粉色分歧，并独立打 Level 4 与 Level 5。
            </p>
            <ul className="task-list">
              {finalReviews.map((v) => (
                <li key={v.aiOutputId}>
                  <button
                    type="button"
                    className="task-btn"
                    onClick={() => router.push(`/adjudicate/${v.aiOutputId}`)}
                  >
                    <span className="task-btn-title">{v.videoOutputId}</span>
                    <span className="badge badge-warn">
                      {v.openCount > 0 ? `${v.openCount} 处分歧` : "无分歧 · 需打 L4/L5"}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        {!isFinalAdjudicator ? (
        <section className="section-block">
          <h2 className="section-title">可认领（未满 3 位初评）</h2>
          {claimable.length === 0 ? (
            <div className="muted">暂无可认领视频</div>
          ) : (
            <ul className="task-list">
              {claimable.map((c) => (
                <li key={c.videoOutputId}>
                  <button
                    type="button"
                    className="task-btn"
                    disabled={claimingId === c.videoOutputId}
                    onClick={() => onClaim(c.videoOutputId)}
                  >
                    <span className="task-btn-title">{c.videoOutputId}</span>
                    <span className="badge">
                      {claimingId === c.videoOutputId
                        ? "认领中…"
                        : `认领 (${c.slotsTaken ?? 0}/${c.slotsTotal ?? 3})`}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
        ) : null}

        <section className="section-block">
          <h2 className="section-title">分派任务 · 待完成</h2>
          {renderTaskList(sharedPending, "暂无分派待办")}
        </section>

        <section className="section-block">
          <h2 className="section-title">已认领 · 待完成</h2>
          {renderTaskList(exclusivePending, "暂无已认领待办")}
        </section>

        <section className="section-block">
          <h2 className="section-title">已完成</h2>
          {renderTaskList(completed, "暂无已完成任务")}
        </section>
      </div>
    </main>
  );
}
