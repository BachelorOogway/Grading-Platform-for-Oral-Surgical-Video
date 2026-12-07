"use client";

import { useCallback, useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import type { GlobalGradingMetrics } from "@/lib/globalGradingMetrics";
import {
  formatMetricNumber,
  formatMetricRate,
} from "@/lib/globalGradingMetrics";
import { AdminGradingFormView } from "@/components/admin/AdminGradingFormView";
import { normalizeVideoOutputId } from "@/lib/videoId";

type NumericRange = { start: number; end: number };

type ConfigForm = {
  rangeStart: number;
  rangeEnd: number;
};

type UploadForm = {
  videoOutputId: string;
  aiOutputText: string;
};

type GradingListItem = {
  taskAssignmentId: string;
  expertId: string;
  expertName: string;
  videoOutputId: string;
  kind: string;
  submittedAt: string;
  gradingUpdatedAt?: string | null;
  gradingData?: unknown;
};

type MetricCard = {
  label: string;
  value: string;
  hint: string;
};

type UploadConflict = {
  videoOutputId: string;
  existingVideoOutputId?: string;
  existingUpdatedAt?: string;
  existingGradingCount?: number;
  pendingText: string;
};

function MetricSection({
  title,
  lead,
  loading,
  empty,
  summary,
  cards,
  onRefresh,
}: {
  title: string;
  lead: string;
  loading: boolean;
  empty: boolean;
  summary?: string;
  cards: MetricCard[];
  onRefresh: () => void;
}) {
  return (
    <section className="section-block">
      <div className="page-header-row">
        <h2 className="section-title" style={{ margin: 0 }}>
          {title}
        </h2>
        <button
          type="button"
          onClick={onRefresh}
          disabled={loading}
          className="btn btn-ghost"
        >
          {loading ? "刷新中..." : "刷新"}
        </button>
      </div>
      <p className="page-lead" style={{ marginTop: 10 }}>
        {lead}
      </p>
      {loading && empty ? (
        <div className="muted">加载中...</div>
      ) : empty ? (
        <div className="muted">暂无评分数据，提交后将在此显示全局指标。</div>
      ) : (
        <>
          {summary ? (
            <div className="muted" style={{ marginBottom: 12, fontSize: 13 }}>
              {summary}
            </div>
          ) : null}
          <div className="admin-metric-grid">
            {cards.map((m) => (
              <div key={m.label} className="admin-metric-card">
                <div className="admin-metric-label">{m.label}</div>
                <div className="admin-metric-value">{m.value}</div>
                <div className="admin-metric-hint">{m.hint}</div>
              </div>
            ))}
          </div>
        </>
      )}
    </section>
  );
}

export default function AdminPage() {
  const [loading, setLoading] = useState(false);
  const [uploadLoading, setUploadLoading] = useState(false);
  const [uploadInfo, setUploadInfo] = useState<string | null>(null);
  const [configInfo, setConfigInfo] = useState<string | null>(null);
  const [configLoading, setConfigLoading] = useState(false);
  const [gradings, setGradings] = useState<GradingListItem[]>([]);
  const [gradingsLoading, setGradingsLoading] = useState(false);
  const [regradeInfo, setRegradeInfo] = useState<string | null>(null);
  const [regradingId, setRegradingId] = useState<string | null>(null);
  const [globalMetrics, setGlobalMetrics] =
    useState<GlobalGradingMetrics | null>(null);
  const [metricsLoading, setMetricsLoading] = useState(false);
  const [uploadConflict, setUploadConflict] = useState<UploadConflict | null>(
    null,
  );
  const [expandedGradingId, setExpandedGradingId] = useState<string | null>(null);
  const [unlocked, setUnlocked] = useState(false);
  const [authChecking, setAuthChecking] = useState(true);
  const [unlockSecret, setUnlockSecret] = useState("");
  const [unlockError, setUnlockError] = useState<string | null>(null);
  const [unlockLoading, setUnlockLoading] = useState(false);
  const [experts, setExperts] = useState<
    {
      expertId: string;
      name: string;
      isFinalAdjudicator?: boolean;
      createdAt: string;
      assignmentCount?: number;
      gradingCount?: number;
    }[]
  >([]);
  const [progress, setProgress] = useState<{
    summary: {
      expertCount: number;
      videoCount: number;
      fullSlots: number;
      fullyGraded: number;
      claimed: number;
      completed: number;
      pending: number;
    };
    experts: Array<{
      expertId: string;
      name: string;
      claimed: number;
      completed: number;
      pending: number;
      regrade: number;
      pendingVideos: string[];
      completedVideos: string[];
    }>;
  } | null>(null);
  const [progressLoading, setProgressLoading] = useState(false);
  const [expertName, setExpertName] = useState("");
  const [expertPassword, setExpertPassword] = useState("");
  const [expertInfo, setExpertInfo] = useState<string | null>(null);
  const [expertLoading, setExpertLoading] = useState(false);
  const [removingExpertId, setRemovingExpertId] = useState<string | null>(null);

  const { register, handleSubmit, formState, reset, setValue, setFocus } =
    useForm<UploadForm>({
      defaultValues: { videoOutputId: "", aiOutputText: "" },
      mode: "onChange",
    });

  const {
    register: registerConfig,
    handleSubmit: handleConfigSubmit,
    reset: resetConfig,
  } = useForm<ConfigForm>({
    defaultValues: {
      rangeStart: 1,
      rangeEnd: 200,
    },
  });

  const loadProgress = useCallback(async () => {
    setProgressLoading(true);
    try {
      const res = await fetch("/api/admin/progress", { credentials: "include" });
      if (res.status === 401) {
        setUnlocked(false);
        setProgress(null);
        return;
      }
      const data = await res.json().catch(() => ({}));
      setProgress(data.experts ? data : null);
    } catch {
      setProgress(null);
    } finally {
      setProgressLoading(false);
    }
  }, []);

  const loadExperts = useCallback(async () => {
    try {
      const res = await fetch("/api/admin/experts", { credentials: "include" });
      if (res.status === 401) {
        setUnlocked(false);
        return;
      }
      const data = await res.json().catch(() => ({}));
      setExperts(data.items ?? []);
    } catch {
      setExperts([]);
    }
  }, []);

  const loadGradings = useCallback(async () => {
    setGradingsLoading(true);
    try {
      const res = await fetch("/api/admin/gradings", { credentials: "include" });
      if (res.status === 401) {
        setUnlocked(false);
        setGradings([]);
        return;
      }
      const data = await res.json().catch(() => ({}));
      setGradings(data.items ?? []);
    } finally {
      setGradingsLoading(false);
    }
  }, []);

  const loadGlobalMetrics = useCallback(async () => {
    setMetricsLoading(true);
    try {
      const res = await fetch("/api/admin/global-metrics", {
        credentials: "include",
      });
      if (res.status === 401) {
        setUnlocked(false);
        setGlobalMetrics(null);
        return;
      }
      const data = await res.json().catch(() => ({}));
      setGlobalMetrics(data.metrics ?? null);
    } catch {
      setGlobalMetrics(null);
    } finally {
      setMetricsLoading(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setAuthChecking(true);
      try {
        const res = await fetch("/api/admin/unlock", { credentials: "include" });
        if (!cancelled) setUnlocked(res.ok);
      } catch {
        if (!cancelled) setUnlocked(false);
      } finally {
        if (!cancelled) setAuthChecking(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!unlocked) return;
    fetch("/api/admin/assignment-config", { credentials: "include" })
      .then((r) => r.json())
      .then((data) => {
        const ex = (data.exclusiveRanges ?? []) as NumericRange[];
        const starts = ex.map((r) => r.start).filter((n) => Number.isFinite(n));
        const ends = ex.map((r) => r.end).filter((n) => Number.isFinite(n));
        resetConfig({
          rangeStart: starts.length ? Math.min(...starts) : 1,
          rangeEnd: ends.length ? Math.max(...ends) : 200,
        });
      })
      .catch(() => {});
    loadGradings();
    loadGlobalMetrics();
    loadExperts();
    loadProgress();
  }, [unlocked, resetConfig, loadGradings, loadGlobalMetrics, loadExperts, loadProgress]);

  async function onCreateExpert(e: React.FormEvent) {
    e.preventDefault();
    setExpertLoading(true);
    setExpertInfo(null);
    try {
      const res = await fetch("/api/admin/experts", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: expertName, password: expertPassword }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setExpertInfo(`创建失败：${data?.error || res.status}`);
        return;
      }
      setExpertInfo(`已创建 ${data.expertId}（${data.name}）。请把账号与密码发给专家。`);
      setExpertName("");
      setExpertPassword("");
      await loadExperts();
    } catch (err) {
      setExpertInfo(`创建失败：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setExpertLoading(false);
    }
  }

  async function onSetAdjudicator(expertId: string) {
    setExpertInfo(null);
    const res = await fetch("/api/admin/experts", {
      method: "PATCH",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ expertId }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      setExpertInfo(`设置终评者失败：${data?.error || res.status}`);
      return;
    }
    setExpertInfo(`已将 ${expertId} 设为终评者。三名初评都完成的视频会进入其终评列表。`);
    await loadExperts();
  }

  async function onRemoveExpert(ex: {
    expertId: string;
    name: string;
    assignmentCount?: number;
    gradingCount?: number;
  }) {
    const a = ex.assignmentCount ?? 0;
    const g = ex.gradingCount ?? 0;
    const detail =
      a > 0 || g > 0
        ? `\n将同时删除其 ${a} 个任务与 ${g} 份评分（AI 输出本身保留）。`
        : "";
    const ok = window.confirm(
      `确定删除专家 ${ex.expertId}（${ex.name}）？${detail}\n此操作不可撤销。`,
    );
    if (!ok) return;

    setRemovingExpertId(ex.expertId);
    setExpertInfo(null);
    try {
      const res = await fetch("/api/admin/experts", {
        method: "DELETE",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ expertId: ex.expertId }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setExpertInfo(`删除失败：${data?.error || res.status}`);
        return;
      }
      setExpertInfo(
        `已删除 ${data.expertId}（${data.name}）` +
          (data.deletedGradings || data.deletedAssignments
            ? `：任务 ${data.deletedAssignments ?? 0}、评分 ${data.deletedGradings ?? 0}`
            : ""),
      );
      await Promise.all([
        loadExperts(),
        loadGradings(),
        loadGlobalMetrics(),
        loadProgress(),
      ]);
    } catch (err) {
      setExpertInfo(`删除失败：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setRemovingExpertId(null);
    }
  }

  async function onUnlock(e: React.FormEvent) {
    e.preventDefault();
    setUnlockLoading(true);
    setUnlockError(null);
    try {
      const res = await fetch("/api/admin/unlock", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ secret: unlockSecret }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setUnlockError(data?.error || "密钥错误");
        setUnlocked(false);
        return;
      }
      setUnlockSecret("");
      setUnlocked(true);
    } catch (err) {
      setUnlockError(err instanceof Error ? err.message : String(err));
    } finally {
      setUnlockLoading(false);
    }
  }

  async function onLogoutAdmin() {
    await fetch("/api/admin/unlock", {
      method: "DELETE",
      credentials: "include",
    });
    setUnlocked(false);
    setGradings([]);
    setGlobalMetrics(null);
    setProgress(null);
  }
  async function onRequestRegrade(item: GradingListItem) {
    const note = window.prompt(
      `退回 ${item.videoOutputId}（${item.expertId}）要求重评。可填写原因（可选）：`,
      "评分质量不足，请重新认真填写后提交。",
    );
    if (note === null) return;

    setRegradingId(item.taskAssignmentId);
    setRegradeInfo(null);
    try {
      const res = await fetch("/api/admin/regrade", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          taskAssignmentId: item.taskAssignmentId,
          note: note.trim(),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setRegradeInfo(`退回失败：${data?.error || res.status}`);
        return;
      }
      setRegradeInfo(
        `${data.message || "已退回要求重评"}${
          typeof data.clearedDiscrepancies === "number" &&
          data.clearedDiscrepancies > 0
            ? `（已清除该视频 ${data.clearedDiscrepancies} 条 discrepancy，待三人全部重评完成后再出现）`
            : ""
        }`,
      );
      await Promise.all([loadGradings(), loadGlobalMetrics(), loadProgress()]);
    } catch (err) {
      setRegradeInfo(`退回失败：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setRegradingId(null);
    }
  }

  async function submitAiOutput(
    values: UploadForm,
    options?: { override?: boolean },
  ) {
    const normalized = normalizeVideoOutputId(values.videoOutputId);
    if (!normalized) {
      setUploadInfo(
        "上传失败：Video ID 无效。请使用独占格式 V01、V02…（V + 正整数）。",
      );
      return;
    }

    setUploadLoading(true);
    setUploadInfo(null);
    try {
      const res = await fetch("/api/admin/aioutput/upload", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          videoOutputId: normalized,
          aiOutputText: values.aiOutputText,
          override: options?.override === true,
        }),
      });
      const data = await res.json().catch(() => ({}));

      if (res.status === 409 && data?.conflict) {
        setUploadConflict({
          videoOutputId: data.videoOutputId || normalized,
          existingVideoOutputId: data.existingVideoOutputId,
          existingUpdatedAt: data.existingUpdatedAt,
          existingGradingCount: data.existingGradingCount ?? 0,
          pendingText: values.aiOutputText,
        });
        setValue("videoOutputId", data.videoOutputId || normalized);
        setUploadInfo(
          `Video ID ${data.videoOutputId || normalized} 已存在。请选择覆盖或更换 Video ID。`,
        );
        return;
      }

      if (!res.ok) {
        setUploadInfo(`上传失败：${data?.error || res.status}`);
        return;
      }

      setUploadConflict(null);
      setUploadInfo(
        data.overridden
          ? `已覆盖 ${data.videoOutputId}，识别到 Level 2 phases：${data.phasesCount}。已作废 ${data.voidedGradings ?? 0} 份打分、清除 ${data.clearedDiscrepancies ?? 0} 条 discrepancy，${data.reopenedAssignments ?? 0} 个任务已退回 PENDING 待重评。`
          : `已保存 ${data.videoOutputId}，识别到 Level 2 phases：${data.phasesCount}。`,
      );
      reset({ videoOutputId: "", aiOutputText: "" });
    } catch (err) {
      setUploadInfo(`上传失败：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setUploadLoading(false);
    }
  }

  async function onUpload(values: UploadForm) {
    await submitAiOutput(values, { override: false });
  }

  async function onConfirmOverride() {
    if (!uploadConflict) return;
    await submitAiOutput(
      {
        videoOutputId: uploadConflict.videoOutputId,
        aiOutputText: uploadConflict.pendingText,
      },
      { override: true },
    );
  }

  function onChangeVideoIdInstead() {
    setUploadConflict(null);
    setUploadInfo("请修改 Video ID 后重新提交（每个 Video ID 只能对应一份 AI 输出）。");
    setFocus("videoOutputId");
  }

  async function onSaveConfig(values: ConfigForm) {
    setConfigLoading(true);
    setConfigInfo(null);
    try {
      const exclusiveRanges: NumericRange[] = [
        { start: Number(values.rangeStart), end: Number(values.rangeEnd) },
      ];
      const res = await fetch("/api/admin/assignment-config", {
        method: "PUT",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ exclusiveRanges, sharedRanges: [] }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.error || "保存失败");
      setConfigInfo("认领区间已保存。专家刷新任务面板后生效。");
    } finally {
      setConfigLoading(false);
    }
  }

  async function onExport() {
    setLoading(true);
    try {
      const res = await fetch("/api/admin/export", {
        method: "GET",
        credentials: "include",
      });
      if (!res.ok) throw new Error(`导出失败：${res.status}`);
      const csvText = await res.text();
      const blob = new Blob([csvText], { type: "text/csv;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "grading_metrics.csv";
      a.click();
      URL.revokeObjectURL(url);
    } finally {
      setLoading(false);
    }
  }

  async function onExportGroundTruth() {
    setLoading(true);
    try {
      const res = await fetch("/api/admin/export/ground-truth", {
        method: "GET",
        credentials: "include",
      });
      if (!res.ok) throw new Error(`导出失败：${res.status}`);
      const csvText = await res.text();
      const blob = new Blob([csvText], { type: "text/csv;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "video_ground_truth.csv";
      a.click();
      URL.revokeObjectURL(url);
    } finally {
      setLoading(false);
    }
  }

  const numInput = { width: 100 };

  if (authChecking) {
    return (
      <main className="app-shell">
        <div className="app-shell-inner" style={{ maxWidth: 440 }}>
          <div className="brand-mark">Admin</div>
          <p className="muted">正在验证管理员会话…</p>
        </div>
      </main>
    );
  }

  if (!unlocked) {
    return (
      <main className="app-shell">
        <div className="app-shell-inner" style={{ maxWidth: 440 }}>
          <div className="brand-mark">Admin</div>
          <h1 className="page-title">管理员解锁</h1>
          <p className="page-lead">
            输入服务器配置的 <code>ADMIN_SECRET</code> 以访问管理后台。密钥仅保存在
            httpOnly Cookie 中，不会暴露给前端打包代码。
          </p>
          <form onSubmit={onUnlock} className="section-block" style={{ display: "grid", gap: 12 }}>
            <label style={{ display: "grid", gap: 6, fontWeight: 700, fontSize: 13 }}>
              ADMIN_SECRET
              <input
                type="password"
                value={unlockSecret}
                onChange={(e) => setUnlockSecret(e.target.value)}
                autoComplete="current-password"
                required
                placeholder="••••••••"
              />
            </label>
            {unlockError ? <div className="notice notice-danger">{unlockError}</div> : null}
            <button type="submit" className="btn btn-primary btn-block" disabled={unlockLoading}>
              {unlockLoading ? "验证中…" : "解锁"}
            </button>
          </form>
        </div>
      </main>
    );
  }

  return (
    <main className="app-shell">
      <div className="app-shell-inner" style={{ maxWidth: 860 }}>
        <div className="page-header-row">
          <div>
            <div className="brand-mark">Admin</div>
            <h1 className="page-title">管理后台</h1>
            <p className="page-lead">配置任务区间、上传 AI 输出、导出指标，并在需要时退回重评。</p>
          </div>
          <button type="button" className="btn btn-ghost" onClick={() => void onLogoutAdmin()}>
            退出管理
          </button>
        </div>

      <div style={{ display: "grid", gap: 16 }}>
        <section className="section-block">
          <h2 className="section-title">专家账号</h2>
          <p className="page-lead" style={{ marginBottom: 14 }}>
            生产环境默认关闭专家自助注册。请在此创建账号，再把姓名与初始密码发给专家。
          </p>
          <form onSubmit={onCreateExpert} style={{ display: "grid", gap: 12 }}>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <label style={{ display: "grid", gap: 6, fontWeight: 700, fontSize: 13, flex: "1 1 160px" }}>
                姓名
                <input
                  value={expertName}
                  onChange={(e) => setExpertName(e.target.value)}
                  required
                  placeholder="专家姓名"
                />
              </label>
              <label style={{ display: "grid", gap: 6, fontWeight: 700, fontSize: 13, flex: "1 1 160px" }}>
                初始密码（≥8 位）
                <input
                  type="password"
                  value={expertPassword}
                  onChange={(e) => setExpertPassword(e.target.value)}
                  required
                  minLength={8}
                  autoComplete="new-password"
                />
              </label>
            </div>
            {expertInfo ? (
              <div
                className={`notice ${
                  expertInfo.startsWith("创建失败") || expertInfo.startsWith("删除失败")
                    ? "notice-danger"
                    : "notice-ok"
                }`}
              >
                {expertInfo}
              </div>
            ) : null}
            <button type="submit" className="btn btn-primary" disabled={expertLoading}>
              {expertLoading ? "创建中…" : "创建专家账号"}
            </button>
          </form>
          {experts.length > 0 ? (
            <ul
              style={{
                marginTop: 14,
                paddingLeft: 0,
                listStyle: "none",
                fontSize: 13,
                lineHeight: 1.7,
                display: "grid",
                gap: 8,
              }}
            >
              {experts.map((ex) => (
                <li
                  key={ex.expertId}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 12,
                    flexWrap: "wrap",
                  }}
                >
                  <span>
                    <code>{ex.expertId}</code> — {ex.name}
                    {ex.isFinalAdjudicator ? (
                      <span className="badge badge-warn" style={{ marginLeft: 8 }}>
                        终评者
                      </span>
                    ) : null}
                    <span className="muted" style={{ marginLeft: 8 }}>
                      任务 {ex.assignmentCount ?? 0} · 评分 {ex.gradingCount ?? 0}
                    </span>
                  </span>
                  <span style={{ display: "flex", gap: 8 }}>
                  <button
                    type="button"
                    className="btn btn-ghost"
                    disabled={ex.isFinalAdjudicator}
                    onClick={() => void onSetAdjudicator(ex.expertId)}
                  >
                    {ex.isFinalAdjudicator ? "当前终评者" : "设为终评者"}
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost"
                    disabled={removingExpertId === ex.expertId}
                    onClick={() => void onRemoveExpert(ex)}
                  >
                    {removingExpertId === ex.expertId ? "删除中…" : "删除"}
                  </button>
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted" style={{ marginTop: 12, fontSize: 13 }}>
              暂无专家账号。
            </p>
          )}
        </section>

        <section className="section-block">
          <div className="page-header-row">
            <h2 className="section-title" style={{ margin: 0 }}>
              专家打分进度
            </h2>
            <button
              type="button"
              className="btn btn-ghost"
              disabled={progressLoading}
              onClick={() => void loadProgress()}
            >
              {progressLoading ? "刷新中..." : "刷新"}
            </button>
          </div>
          <p className="page-lead" style={{ marginTop: 10, marginBottom: 12 }}>
            每位专家已认领、已提交、仍待完成的视频。每个视频 3 位初评者，另有 1 位管理员指定的终评者。
          </p>
          {progress ? (
            <div className="muted" style={{ marginBottom: 12, fontSize: 13 }}>
              专家 {progress.summary.expertCount} · 已上传视频 {progress.summary.videoCount} ·
              认领满 3 人 {progress.summary.fullSlots} · 三人已交 {progress.summary.fullyGraded} ·
              已提交 {progress.summary.completed} / 已认领 {progress.summary.claimed} · 待完成{" "}
              {progress.summary.pending}
            </div>
          ) : null}
          {progressLoading && !progress ? (
            <div className="muted">加载中...</div>
          ) : !progress || progress.experts.length === 0 ? (
            <div className="muted">暂无专家进度。</div>
          ) : (
            <div style={{ overflowX: "auto" }}>
              <table style={{ width: "100%", fontSize: 13, borderCollapse: "collapse" }}>
                <thead>
                  <tr>
                    {["专家", "已认领", "已提交", "待完成", "需重评", "待完成视频"].map((h) => (
                      <th
                        key={h}
                        style={{
                          textAlign: h === "专家" || h === "待完成视频" ? "left" : "right",
                          padding: "6px 8px",
                          borderBottom: "1px solid #e5e7eb",
                          whiteSpace: "nowrap",
                        }}
                      >
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {progress.experts.map((ex) => (
                    <tr key={ex.expertId}>
                      <td style={{ padding: "6px 8px", verticalAlign: "top" }}>
                        <div style={{ fontWeight: 700 }}>{ex.name}</div>
                        <div className="muted">{ex.expertId}</div>
                      </td>
                      <td style={{ textAlign: "right", padding: "6px 8px" }}>{ex.claimed}</td>
                      <td style={{ textAlign: "right", padding: "6px 8px" }}>{ex.completed}</td>
                      <td style={{ textAlign: "right", padding: "6px 8px" }}>{ex.pending}</td>
                      <td style={{ textAlign: "right", padding: "6px 8px" }}>{ex.regrade}</td>
                      <td className="muted" style={{ padding: "6px 8px", maxWidth: 420 }}>
                        {ex.pendingVideos.length > 0 ? ex.pendingVideos.join(", ") : "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section className="section-block">
          <h2 className="section-title">任务区间配置</h2>
          <p className="page-lead" style={{ marginBottom: 14 }}>
            一段连续的可认领视频编号（从 <code>videoOutputId</code> 解析，如 V01 → 1）。
            每个视频最多 3 位专家认领/评分。
          </p>

          <form onSubmit={handleConfigSubmit(onSaveConfig)} style={{ display: "grid", gap: 12 }}>
            <fieldset className="grading-sub" style={{ margin: 0 }}>
              <legend>可认领区间</legend>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                <input type="number" {...registerConfig("rangeStart", { valueAsNumber: true })} style={numInput} />
                <span>—</span>
                <input type="number" {...registerConfig("rangeEnd", { valueAsNumber: true })} style={numInput} />
              </div>
            </fieldset>

            {configInfo ? <div className="notice notice-ok">{configInfo}</div> : null}

            <button type="submit" disabled={configLoading} className="btn btn-primary btn-block">
              {configLoading ? "保存中..." : "保存区间配置"}
            </button>
          </form>
        </section>

        <section className="section-block">
          <h2 className="section-title">上传 AI 输出</h2>
          <p className="page-lead" style={{ marginBottom: 14 }}>
            以独占 Video ID（如 <code>V01</code>）命名并保存。同一 Video ID
            只能有一份 AI 输出；若已存在，系统会询问是否覆盖或更换 ID。
          </p>
          <form onSubmit={handleSubmit(onUpload)} style={{ display: "grid", gap: 12 }}>
            <label style={{ display: "grid", gap: 6, fontWeight: 700, color: "var(--ink-soft)", fontSize: 13 }}>
              Video ID（独占，例如 V01）
              <input
                {...register("videoOutputId", {
                  required: true,
                  validate: (v) =>
                    normalizeVideoOutputId(v) != null ||
                    "格式须为 V + 正整数，如 V01",
                })}
                placeholder="V01"
              />
            </label>
            <label style={{ display: "grid", gap: 6, fontWeight: 700, color: "var(--ink-soft)", fontSize: 13 }}>
              AI 输出纯文本
              <textarea {...register("aiOutputText", { required: true })} rows={10} />
            </label>
            {uploadInfo ? (
              <div
                className={`notice ${
                  uploadInfo.startsWith("上传失败") || uploadConflict
                    ? "notice-danger"
                    : "notice-ok"
                }`}
              >
                {uploadInfo}
              </div>
            ) : null}
            {uploadConflict ? (
              <div className="admin-conflict-box">
                <p style={{ margin: 0, fontSize: 13, lineHeight: 1.5 }}>
                  <strong>{uploadConflict.videoOutputId}</strong> 已存在
                  {uploadConflict.existingUpdatedAt
                    ? `（上次更新：${new Date(uploadConflict.existingUpdatedAt).toLocaleString()}）`
                    : ""}
                  。请选择：
                </p>
                <p
                  style={{
                    margin: "8px 0 0",
                    fontSize: 13,
                    lineHeight: 1.5,
                    color: "#9d174d",
                  }}
                >
                  覆盖会作废该视频已有的{" "}
                  <strong>{uploadConflict.existingGradingCount ?? 0}</strong>{" "}
                  份专家打分，并清除全部 discrepancy
                  记录，相关任务会退回 PENDING 由原专家重新评分。此操作不可撤销。
                </p>
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 10 }}>
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={uploadLoading}
                    onClick={() => void onConfirmOverride()}
                  >
                    {uploadLoading ? "覆盖中..." : "覆盖现有内容"}
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost"
                    disabled={uploadLoading}
                    onClick={onChangeVideoIdInstead}
                  >
                    更换 Video ID
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost"
                    disabled={uploadLoading}
                    onClick={() => {
                      setUploadConflict(null);
                      setUploadInfo(null);
                    }}
                  >
                    取消
                  </button>
                </div>
              </div>
            ) : null}
            <button
              type="submit"
              disabled={uploadLoading || !formState.isValid || Boolean(uploadConflict)}
              className="btn btn-primary btn-block"
            >
              {uploadLoading ? "上传中..." : "保存并解析"}
            </button>
          </form>
        </section>

        <MetricSection
          title="Level 1 全局指标"
          lead="只用终评者提交的评分。术式类型与空间定位的 Correct/Incorrect 不再混入三名初评者的各自答案。"
          loading={metricsLoading}
          empty={!globalMetrics || globalMetrics.formCount === 0}
          summary={
            globalMetrics
              ? `评分表 ${globalMetrics.formCount} · 术式已标注 ${globalMetrics.level1.procedureTypeLabeledCount} · 空间定位已标注 ${globalMetrics.level1.spatialPositioningLabeledCount}`
              : undefined
          }
          onRefresh={() => void loadGlobalMetrics()}
          cards={
            globalMetrics
              ? [
                  {
                    label: "Procedure Type Accuracy",
                    value: formatMetricRate(
                      globalMetrics.level1.procedureTypeAccuracy,
                    ),
                    hint: `正确 / 已标注 · ${globalMetrics.level1.procedureTypeCorrectCount}/${globalMetrics.level1.procedureTypeLabeledCount}`,
                  },
                  {
                    label: "Spatial Positioning Accuracy",
                    value: formatMetricRate(
                      globalMetrics.level1.spatialPositioningAccuracy,
                    ),
                    hint: `正确 / 已标注 · ${globalMetrics.level1.spatialPositioningCorrectCount}/${globalMetrics.level1.spatialPositioningLabeledCount}`,
                  },
                ]
              : []
          }
        />

        <MetricSection
          title="Level 1 池化指标（Σ/Σ）"
          lead="把全部评分表的条目合并后统一计算（分子之和 ÷ 分母之和），不是对每张表的比率取平均。Precision = 正确 ÷ (正确+错误)；Recall = 正确 ÷ (正确+漏检)；F1 = 2PR/(P+R)；幻觉 / 误识别率 = 对应错误数 ÷ AI 输出条目总数。"
          loading={metricsLoading}
          empty={!globalMetrics || globalMetrics.formCount === 0}
          summary={
            globalMetrics
              ? `评分表 ${globalMetrics.pooled.level1.formCount} · 结构条目 ${globalMetrics.pooled.level1.structureTotal} · 器械条目 ${globalMetrics.pooled.level1.instrumentTotal} · 漏检器械 ${globalMetrics.pooled.level1.instrumentMissed}`
              : undefined
          }
          onRefresh={() => void loadGlobalMetrics()}
          cards={
            globalMetrics
              ? (() => {
                  const p = globalMetrics.pooled.level1;
                  return [
                    {
                      label: "Structure Precision",
                      value: formatMetricRate(p.structurePrecision),
                      hint: `正确 / 总条目 · ${p.structureCorrect}/${p.structureTotal}`,
                    },
                    {
                      label: "Structure Hallucination Rate",
                      value: formatMetricRate(p.structureHallucinationRate),
                      hint: `hallucination / 总条目 · ${p.structureHallucination}/${p.structureTotal}`,
                    },
                    {
                      label: "Structure Misrecognition Rate",
                      value: formatMetricRate(p.structureMisrecognitionRate),
                      hint: `misrecognition / 总条目 · ${p.structureMisrecognition}/${p.structureTotal}`,
                    },
                    {
                      label: "Instrument Precision",
                      value: formatMetricRate(p.instrumentPrecision),
                      hint: `正确 / 总条目 · ${p.instrumentCorrect}/${p.instrumentTotal}`,
                    },
                    {
                      label: "Instrument Recall",
                      value: formatMetricRate(p.instrumentRecall),
                      hint: `正确 / (正确+漏检) · ${p.instrumentCorrect}/${p.instrumentCorrect + p.instrumentMissed}`,
                    },
                    {
                      label: "Instrument F1",
                      value: formatMetricRate(p.instrumentF1),
                      hint: "2PR / (P+R)，基于池化 Precision 与 Recall",
                    },
                    {
                      label: "Instrument Hallucination Rate",
                      value: formatMetricRate(p.instrumentHallucinationRate),
                      hint: `hallucination / 总条目 · ${p.instrumentHallucination}/${p.instrumentTotal}`,
                    },
                    {
                      label: "Instrument Misrecognition Rate",
                      value: formatMetricRate(p.instrumentMisrecognitionRate),
                      hint: `misrecognition / 总条目 · ${p.instrumentMisrecognition}/${p.instrumentTotal}`,
                    },
                  ];
                })()
              : []
          }
        />

        <MetricSection
          title="Level 2 全局指标 · Missed Phases"
          lead="对比 AI 与专家的遗漏阶段数量相关（Pearson r），并统计遗漏内容是否正确。"
          loading={metricsLoading}
          empty={!globalMetrics || globalMetrics.formCount === 0}
          summary={
            globalMetrics
              ? `评分表 ${globalMetrics.formCount} · 数量成对样本 ${globalMetrics.level2.countPairCount} · 内容已标注 ${globalMetrics.level2.contentLabeledCount}`
              : undefined
          }
          onRefresh={() => void loadGlobalMetrics()}
          cards={
            globalMetrics
              ? [
                  {
                    label: "Count Correlation (r)",
                    value: formatMetricNumber(
                      globalMetrics.level2.missedPhasesCountCorrelation,
                      3,
                    ),
                    hint: `Pearson r · AI vs 专家遗漏阶段数 · n=${globalMetrics.level2.countPairCount}`,
                  },
                  {
                    label: "Content Accuracy",
                    value: formatMetricRate(
                      globalMetrics.level2.missedPhasesContentAccuracy,
                    ),
                    hint: `遗漏内容正确 / 已标注 · ${globalMetrics.level2.contentCorrectCount}/${globalMetrics.level2.contentLabeledCount}`,
                  },
                ]
              : []
          }
        />

        <MetricSection
          title="Level 2 tIoU / mAP（分层平均）"
          lead="阶段 → 专家×视频 → 视频 → 全局，每一层都是算术平均。专家×视频 = 该表单各阶段 mean；视频 = 已提交专家的 mean；全局 = 各视频等权 mean（不是阶段池化 Σ/Σ）。"
          loading={metricsLoading}
          empty={!globalMetrics || globalMetrics.formCount === 0}
          summary={
            globalMetrics
              ? `评分表 ${globalMetrics.temporalHierarchy.formCount} · 视频 ${globalMetrics.temporalHierarchy.videoCount} · 有值视频 ${globalMetrics.temporalHierarchy.videoWithValueCount}`
              : undefined
          }
          onRefresh={() => void loadGlobalMetrics()}
          cards={
            globalMetrics
              ? (() => {
                  const h = globalMetrics.temporalHierarchy;
                  return [
                    {
                      label: "Mean tIoU",
                      value: formatMetricNumber(h.meanTemporalIoU, 3),
                      hint: `视频等权平均 · n=${h.videoWithValueCount}`,
                    },
                    {
                      label: "mAP@IoU",
                      value: formatMetricNumber(h.mapAtIoU, 3),
                      hint: `视频等权平均 · n=${h.videoWithValueCount}`,
                    },
                  ];
                })()
              : []
          }
        />

        <MetricSection
          title="Level 2 池化指标（Σ/Σ）· Content / Segmentation"
          lead="把全部评分表的阶段合并后统一计算（分子之和 ÷ 分母之和）。tIoU / mAP 见上方「分层平均」。"
          loading={metricsLoading}
          empty={!globalMetrics || globalMetrics.formCount === 0}
          summary={
            globalMetrics
              ? `评分表 ${globalMetrics.pooled.level2.formCount} · 阶段总数 ${globalMetrics.pooled.level2.phaseTotal}`
              : undefined
          }
          onRefresh={() => void loadGlobalMetrics()}
          cards={
            globalMetrics
              ? (() => {
                  const p = globalMetrics.pooled.level2;
                  return [
                    {
                      label: "Segmentation Correct Rate",
                      value: formatMetricRate(p.segmentationCorrectRate),
                      hint: `分割正确 / 全部阶段 · ${p.segmentationCorrect}/${p.phaseTotal}`,
                    },
                    {
                      label: "Content Accuracy",
                      value: formatMetricRate(p.contentAccuracy),
                      hint: `内容正确 / 全部阶段 · ${p.contentCorrect}/${p.phaseTotal}`,
                    },
                    {
                      label: "Content Hallucination Rate",
                      value: formatMetricRate(p.contentHallucinationRate),
                      hint: `hallucination / 全部阶段 · ${p.contentHallucination}/${p.phaseTotal}`,
                    },
                    {
                      label: "Content Misrecognition Rate",
                      value: formatMetricRate(p.contentMisrecognitionRate),
                      hint: `misrecognition / 全部阶段 · ${p.contentMisrecognition}/${p.phaseTotal}`,
                    },
                  ];
                })()
              : []
          }
        />

        <MetricSection
          title="Level 3 全局指标"
          lead="Exit：AI 与专家对「手术是否已完成」的判定。Global Precision、Nomenclature Accuracy 与 Safety Fail Rate 均在全部「有对应判定」的评分表上计算（含专家认为手术已完成的表单，口径一致）。False Exit：AI 说已完成但专家认为未完成。"
          loading={metricsLoading}
          empty={!globalMetrics || globalMetrics.formCount === 0}
          summary={
            globalMetrics
              ? `评分表 ${globalMetrics.formCount} · Exit 可用 ${globalMetrics.level3.exitEligibleCount} · 专家认为尚未结束 ${globalMetrics.level3.incompleteExpertCount}`
              : undefined
          }
          onRefresh={() => void loadGlobalMetrics()}
          cards={
            globalMetrics
              ? [
                  {
                    label: "Exit Precision",
                    value: formatMetricRate(globalMetrics.level3.exitPrecision),
                    hint: `TP/(AI 判完成) · ${globalMetrics.level3.exitTruePositive}/${globalMetrics.level3.exitTruePositive + globalMetrics.level3.exitFalsePositive}`,
                  },
                  {
                    label: "Exit Recall",
                    value: formatMetricRate(globalMetrics.level3.exitRecall),
                    hint: `TP/(专家判完成) · ${globalMetrics.level3.exitTruePositive}/${globalMetrics.level3.exitTruePositive + globalMetrics.level3.exitFalseNegative}`,
                  },
                  {
                    label: "Global Precision",
                    value: formatMetricRate(globalMetrics.level3.globalPrecision),
                    hint: `下一步正确数 / 有 Next Action 判定的表数 · ${globalMetrics.level3.nextActionCorrectCount}/${globalMetrics.level3.nextActionLabeledCount}`,
                  },
                  {
                    label: "Nomenclature Accuracy",
                    value: formatMetricRate(
                      globalMetrics.level3.nomenclatureAccuracy,
                    ),
                    hint: `术语规范数 / 有 Nomenclature 判定的表数 · ${globalMetrics.level3.nomenclatureCorrectCount}/${globalMetrics.level3.nomenclatureLabeledCount}`,
                  },
                  {
                    label: "Safety Fail Rate",
                    value: formatMetricRate(globalMetrics.level3.safetyFailRate),
                    hint: `Safety Fail 数 / 有 Safety 判定的表数 · ${globalMetrics.level3.safetyFailCount}/${globalMetrics.level3.safetyLabeledCount}`,
                  },
                  {
                    label: "False Exit Rate",
                    value: formatMetricRate(globalMetrics.level3.falseExitRate),
                    hint: `AI 判完成但专家认为未结束 / 全部表 · ${globalMetrics.level3.exitFalsePositive}/${globalMetrics.formCount}`,
                  },
                ]
              : []
          }
        />

        <MetricSection
          title="Level 4 · AI vs Expert"
          lead="全部评分表 × 全部 OSATS 维度（6 维，不含 Use of Assistants）上，AI 分数与专家分数的对齐指标（MAE / LCC / SROCC）。专家表单不展示 AI 分，以免干扰判断。"
          loading={metricsLoading}
          empty={!globalMetrics || globalMetrics.level4.formCount === 0}
          summary={
            globalMetrics
              ? `评分表 ${globalMetrics.level4.formCount} · 分数成对样本 ${globalMetrics.level4.pairCount}`
              : undefined
          }
          onRefresh={() => void loadGlobalMetrics()}
          cards={
            globalMetrics
              ? [
                  {
                    label: "MAE",
                    value: formatMetricNumber(globalMetrics.level4.mae, 3),
                    hint: "平均 |AI − 专家| · 1–5 分制",
                  },
                  {
                    label: "LCC",
                    value: formatMetricNumber(globalMetrics.level4.lcc, 3),
                    hint: "Pearson 线性相关",
                  },
                  {
                    label: "SROCC",
                    value: formatMetricNumber(globalMetrics.level4.srocc, 3),
                    hint: "Spearman 秩相关",
                  },
                ]
              : []
          }
        />

        <MetricSection
          title="专家间一致性 · iccAbsoluteAgreement"
          lead="对所有已有 ≥2 位专家提交 Level4 分数的视频计算：每对专家算 ICC(2,1) 绝对一致性，再 Fisher-z 汇总为一个总体值（不再区分 SHARED）。"
          loading={metricsLoading}
          empty={!globalMetrics || globalMetrics.level4.formCount === 0}
          summary={
            globalMetrics
              ? `多专家视频 ${globalMetrics.interExpert.sharedVideoCount} · 专家 ${globalMetrics.interExpert.sharedExpertCount} · 专家对 ${globalMetrics.interExpert.expertPairCount}${
                  globalMetrics.interExpert.sharedVideoCount === 0
                    ? " · 尚无「同一视频 ≥2 位专家」的 Level4 打分，故 icc 为空"
                    : ""
                }`
              : undefined
          }
          onRefresh={() => void loadGlobalMetrics()}
          cards={
            globalMetrics
              ? [
                  {
                    label: "iccAbsoluteAgreement",
                    value: formatMetricNumber(globalMetrics.interExpert.icc, 3),
                    hint: "ICC(2,1) 绝对一致性（两两计算后汇总）",
                  },
                ]
              : []
          }
        />

        <MetricSection
          title="Level 5 · Operative Report Score"
          lead="每位专家的报告总分（0–100；auto-fail 记为 0）。总体均值/标准差汇总全部已完整打分的专家表；每个视频再算该视频上各位专家分数的均值与样本标准差。视频级 auto-fail：任一专家标记即计为该视频 auto-fail。"
          loading={metricsLoading}
          empty={
            !globalMetrics ||
            !globalMetrics.level5 ||
            globalMetrics.level5.labeledFormCount === 0
          }
          summary={
            globalMetrics?.level5
              ? `完整 Level 5 评分表 ${globalMetrics.level5.labeledFormCount} · 视频 ${globalMetrics.level5.videoCount} · auto-fail 视频 ${globalMetrics.level5.autoFailVideoCount}`
              : undefined
          }
          onRefresh={() => void loadGlobalMetrics()}
          cards={
            globalMetrics?.level5
              ? [
                  {
                    label: "Overall mean",
                    value: formatMetricNumber(globalMetrics.level5.overallMean, 2),
                    hint: "所有专家表报告分的算术平均",
                  },
                  {
                    label: "Overall SD",
                    value: formatMetricNumber(globalMetrics.level5.overallSd, 2),
                    hint: "样本标准差（n−1）；不足 2 份时为空",
                  },
                  {
                    label: "Auto-fail Videos",
                    value: String(globalMetrics.level5.autoFailVideoCount),
                    hint: "任一专家标记 auto-fail 的视频数",
                  },
                  {
                    label: "Auto-fail Rate",
                    value: formatMetricRate(globalMetrics.level5.autoFailVideoRate),
                    hint: "auto-fail 视频数 ÷ 有完整 Level 5 的视频数",
                  },
                ]
              : []
          }
        />

        {globalMetrics?.level5 && globalMetrics.level5.perVideo.length > 0 ? (
          <section className="section-block">
            <h2 className="section-title">Level 5 · 每视频报告分</h2>
            <p className="page-lead" style={{ marginBottom: 12, fontSize: 13 }}>
              每个视频上各位专家报告分的均值与标准差（通常最多 3 位）。
            </p>
            <div style={{ overflowX: "auto" }}>
              <table
                style={{
                  width: "100%",
                  fontSize: 13,
                  borderCollapse: "collapse",
                }}
              >
                <thead>
                  <tr>
                    <th style={{ textAlign: "left", padding: "6px 8px", borderBottom: "1px solid #e5e7eb" }}>
                      Video
                    </th>
                    <th style={{ textAlign: "right", padding: "6px 8px", borderBottom: "1px solid #e5e7eb" }}>
                      Experts
                    </th>
                    <th style={{ textAlign: "right", padding: "6px 8px", borderBottom: "1px solid #e5e7eb" }}>
                      Mean
                    </th>
                    <th style={{ textAlign: "right", padding: "6px 8px", borderBottom: "1px solid #e5e7eb" }}>
                      SD
                    </th>
                    <th style={{ textAlign: "left", padding: "6px 8px", borderBottom: "1px solid #e5e7eb" }}>
                      Scores
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {globalMetrics.level5.perVideo.map((v) => (
                    <tr key={v.videoOutputId}>
                      <td style={{ padding: "6px 8px" }}>{v.videoOutputId}</td>
                      <td style={{ textAlign: "right", padding: "6px 8px" }}>
                        {v.expertCount}
                      </td>
                      <td style={{ textAlign: "right", padding: "6px 8px" }}>
                        {formatMetricNumber(v.mean, 2)}
                      </td>
                      <td style={{ textAlign: "right", padding: "6px 8px" }}>
                        {formatMetricNumber(v.sd, 2)}
                      </td>
                      <td className="muted" style={{ padding: "6px 8px" }}>
                        {v.scores.join(", ")}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        ) : null}

        <section className="section-block">
          <h2 className="section-title">导出 CSV</h2>
          <p className="page-lead" style={{ marginBottom: 14 }}>
            指标 CSV：全局摘要 + 每条评分明细。Ground truth CSV：每个视频一行（多专家时取
            最早提交的第一位专家），含校正后 L1–L3 与 Level 4 专家打分。
          </p>
          <div style={{ display: "grid", gap: 10 }}>
            <button
              type="button"
              onClick={onExport}
              disabled={loading}
              className="btn btn-primary btn-block"
            >
              {loading ? "导出中..." : "Export Metrics CSV"}
            </button>
            <button
              type="button"
              onClick={() => void onExportGroundTruth()}
              disabled={loading}
              className="btn btn-ghost btn-block"
            >
              {loading ? "导出中..." : "Export Ground Truth CSV"}
            </button>
          </div>
        </section>

        <section className="section-block">
          <div className="page-header-row">
            <h2 className="section-title" style={{ margin: 0 }}>
              已提交评分 · 退回重评
            </h2>
            <button
              type="button"
              onClick={() => {
                void loadGradings();
                void loadGlobalMetrics();
              }}
              disabled={gradingsLoading || metricsLoading}
              className="btn btn-ghost"
            >
              {gradingsLoading || metricsLoading ? "刷新中..." : "刷新"}
            </button>
          </div>
          <p className="page-lead" style={{ marginTop: 10 }}>
            可展开查看完整评分表内容。若质量不佳，可退回重评：任务变回 Pending，旧提交删除，专家需重新填写。
          </p>
          {regradeInfo ? (
            <div
              className={`notice ${regradeInfo.startsWith("退回失败") ? "notice-danger" : "notice-ok"}`}
            >
              {regradeInfo}
            </div>
          ) : null}
          {gradingsLoading && gradings.length === 0 ? (
            <div className="muted">加载中...</div>
          ) : gradings.length === 0 ? (
            <div className="muted">暂无已完成评分</div>
          ) : (
            <ul className="task-list">
              {gradings.map((g) => {
                const expanded = expandedGradingId === g.taskAssignmentId;
                return (
                  <li key={g.taskAssignmentId}>
                    <div className="admin-grading-item">
                      <div className="task-btn" style={{ cursor: "default" }}>
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div className="task-btn-title">
                            {g.videoOutputId} · {g.expertId}
                          </div>
                          <div className="task-btn-meta" style={{ marginTop: 4 }}>
                            {g.expertName} · {g.kind} · 首次{" "}
                            {new Date(g.submittedAt).toLocaleString()}
                            {g.gradingUpdatedAt
                              ? ` · 更新 ${new Date(g.gradingUpdatedAt).toLocaleString()}`
                              : ""}
                          </div>
                        </div>
                        <div style={{ display: "flex", gap: 8, flexShrink: 0 }}>
                          <button
                            type="button"
                            className="btn btn-ghost"
                            onClick={() =>
                              setExpandedGradingId(
                                expanded ? null : g.taskAssignmentId,
                              )
                            }
                          >
                            {expanded ? "收起" : "查看评分"}
                          </button>
                          <button
                            type="button"
                            disabled={regradingId === g.taskAssignmentId}
                            onClick={() => onRequestRegrade(g)}
                            className="btn btn-ghost"
                            style={{
                              borderColor: "var(--warn-line)",
                              background: "var(--warn-bg)",
                              color: "var(--warn)",
                              whiteSpace: "nowrap",
                            }}
                          >
                            {regradingId === g.taskAssignmentId
                              ? "退回中..."
                              : "退回重评"}
                          </button>
                        </div>
                      </div>
                      {expanded ? (
                        <div className="admin-grading-detail">
                          <AdminGradingFormView gradingData={g.gradingData} />
                        </div>
                      ) : null}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>
      </div>
    </main>
  );
}
