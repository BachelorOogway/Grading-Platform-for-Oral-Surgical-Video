"use client";

import { createContext, useContext, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import type {
  UseFormRegister,
  FieldErrors,
  UseFormHandleSubmit,
  UseFormWatch,
  UseFormSetValue,
} from "react-hook-form";
import type { AiParsedData } from "@/lib/aiOutputParser";
import {
  computeLevel2ContentMetrics,
  computeLevel2TemporalMetrics,
  effectivePhaseTrueTimes,
  formatIoU,
  normalizeTimeInput,
  TIME_RE,
  temporalIoU,
  timeToSeconds,
} from "@/lib/temporalMetrics";
import {
  buildLevel1LiveMetrics,
  countIncorrectItems,
  filledStringList,
  formatMetric,
  getGradingIncompleteFields,
  gradingFieldDomId,
  scrollToGradingField,
  type GradingForm,
} from "@/lib/gradingForm";
import { LEVEL4_DIMENSIONS } from "@/lib/level4Dimensions";
import {
  LEVEL5_AUTO_FAIL_CRITERIA,
  LEVEL5_DIMENSIONS,
  LEVEL5_MAX_TOTAL,
  level5ScoreFromGrading,
} from "@/lib/level5Dimensions";
import { Level5ReportView } from "@/components/grading/Level5ReportView";
import { MissedItemsField } from "@/components/grading/MissedItemsField";

const FormDomPrefixContext = createContext("");

// Radio groups are scoped by their form owner, so side-by-side columns
// (each rendered in its own <form>) never share a group.

function FieldAnchor({
  id,
  error,
  highlight = false,
  children,
  style,
  className = "",
  alignKey,
}: {
  id: string;
  error: boolean;
  highlight?: boolean;
  children: React.ReactNode;
  style?: React.CSSProperties;
  className?: string;
  alignKey?: string;
}) {
  const domPrefix = useContext(FormDomPrefixContext);
  const keyedId = domPrefix ? `${domPrefix}-${id}` : id;
  const rowKey = alignKey ?? id;
  return (
    <div
      id={gradingFieldDomId(keyedId)}
      data-align-key={rowKey}
      className={`${className}${error ? " grading-error" : ""}${
        highlight ? " grading-consensus-hot" : ""
      }`.trim()}
      style={{
        ...style,
        ...(highlight
          ? {
              background: "#fce7f3",
              boxShadow: "inset 0 0 0 1px #f9a8d4",
              borderRadius: 8,
              pointerEvents: "auto",
            }
          : null),
      }}
    >
      {children}
      {error ? <div className="grading-error-hint">This field is required</div> : null}
    </div>
  );
}

function DiscrepancySolveRadio({
  selected,
  onToggle,
}: {
  selected: boolean;
  onToggle: () => void;
}) {
  return (
    <label
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 6,
        marginTop: 8,
        color: "#dc2626",
        fontWeight: 700,
        fontSize: 13,
        cursor: "pointer",
        userSelect: "none",
      }}
    >
      <input
        type="radio"
        checked={selected}
        onClick={(e) => {
          e.preventDefault();
          onToggle();
        }}
        onChange={() => {}}
        style={{
          accentColor: "#dc2626",
          width: 15,
          height: 15,
          cursor: "pointer",
        }}
      />
      discrepancy solve
    </label>
  );
}
function CorrectIncorrect({
  legend,
  name,
  register,
  setValue,
  watch,
  disabled,
  onCorrectChange,
}: {
  legend: string;
  name: string;
  register: UseFormRegister<GradingForm>;
  setValue: UseFormSetValue<GradingForm>;
  watch: UseFormWatch<GradingForm>;
  disabled?: boolean;
  onCorrectChange?: (value: "correct" | "incorrect") => void;
}) {
  // Register for validation / RHF bookkeeping; HTML name is prefixed so
  // side-by-side discrepancy columns do not share one browser radio group.
  register(name as any, { required: true });
  const domPrefix = useContext(FormDomPrefixContext);
  const htmlName = `${domPrefix || "form"}__${name}`;
  const current = watch(name as any);
  const pick = (v: "correct" | "incorrect") => {
    setValue(name as any, v, {
      shouldValidate: true,
      shouldDirty: true,
      shouldTouch: true,
    });
    onCorrectChange?.(v);
  };
  return (
    <fieldset style={{ border: 0, padding: 0, margin: 0 }}>
      <legend className="choice-legend">{legend}</legend>
      <div className="choice-row">
        <label>
          <input
            type="radio"
            name={htmlName}
            value="correct"
            checked={current === "correct"}
            disabled={disabled}
            onChange={() => pick("correct")}
          />
          Correct
        </label>
        <label>
          <input
            type="radio"
            name={htmlName}
            value="incorrect"
            checked={current === "incorrect"}
            disabled={disabled}
            onChange={() => pick("incorrect")}
          />
          Incorrect
        </label>
      </div>
    </fieldset>
  );
}

function IncorrectReasonRadios({
  name,
  register,
  disabled,
  required,
}: {
  name: string;
  register: UseFormRegister<GradingForm>;
  disabled?: boolean;
  required: boolean;
}) {
  const reg = register(name as any, {
    validate: (v) => {
      if (!required) return true;
      return (
        v === "hallucination_absent" ||
        v === "misrecognition_present" ||
        "Please select a reason"
      );
    },
  });

  return (
    <div className="grading-reason">
      <div style={{ fontSize: 12, fontWeight: 700, color: "var(--warn)" }}>
        Why is this Incorrect?
      </div>
      <label style={{ display: "flex", gap: 8, alignItems: "flex-start", fontSize: 13 }}>
        <input
          type="radio"
          value="hallucination_absent"
          {...reg}
          disabled={disabled}
          style={{ marginTop: 2 }}
        />
        <span>hallucination</span>
      </label>
      <label style={{ display: "flex", gap: 8, alignItems: "flex-start", fontSize: 13 }}>
        <input
          type="radio"
          value="misrecognition_present"
          {...reg}
          disabled={disabled}
          style={{ marginTop: 2 }}
        />
        <span>misrecognition</span>
      </label>
    </div>
  );
}

function Level5Card({
  parsedReport,
  register,
  watch,
  completed,
  hasError,
}: {
  parsedReport: string;
  register: UseFormRegister<GradingForm>;
  watch: UseFormWatch<GradingForm>;
  completed?: boolean;
  hasError: (id: string) => boolean;
}) {
  const watchedDims = watch("level5.dimensions");
  const watchedAutoFail = watch("level5.autoFail");
  const watchedAutoRemarks = watch("level5.autoFailRemarks");
  const score = level5ScoreFromGrading({
    level5: {
      autoFail: watchedAutoFail,
      autoFailRemarks: watchedAutoRemarks,
      dimensions: LEVEL5_DIMENSIONS.map((d) => ({
        key: d.key,
        score: watchedDims?.[d.key]?.score,
        errors: watchedDims?.[d.key]?.errors,
        remarks: watchedDims?.[d.key]?.remarks,
      })),
    },
  });

  const domPrefix = useContext(FormDomPrefixContext);
  return (
    <div
      className="grading-card"
      id={gradingFieldDomId(domPrefix ? `${domPrefix}-l5-report` : "l5-report")}
    >
      <div className="grading-card-title">Level 5 — Operative Report</div>
      <p className="page-lead" style={{ marginBottom: 12, fontSize: 13 }}>
        Read the AI Level 5 output —operative report first (free-form; no
        fixed headings required), then score the six VLM-alignment dimensions
        (max{" "}
        {LEVEL5_MAX_TOTAL}). A critical auto-fail zeros the entire report
        score. Level 5 is scored independently — it is not part of the
        three-expert discrepancy regrade.
      </p>

      <Level5ReportView report={parsedReport} />

      <div style={{ fontWeight: 700, margin: "16px 0 4px" }}>
        Expert evaluation rubric
      </div>
      <p className="page-lead" style={{ marginBottom: 8, fontSize: 13 }}>
        Please score the quality of the operative report in following dimensions.
      </p>

      {LEVEL5_DIMENSIONS.map((d, idx) => {
        const base = `level5.dimensions.${d.key}`;
        const scorePath = `${base}.score`;
        const scoreErr = hasError(`l5-${d.key}-score`);
        return (
          <FieldAnchor
            key={d.key}
            id={`l5-${d.key}-score`}
            error={scoreErr}
            style={{
              marginBottom: 12,
              padding: 10,
              border: "1px solid var(--border, #e5e7eb)",
              borderRadius: 8,
            }}
          >
            <div style={{ fontWeight: 700, marginBottom: 4 }}>
              {idx + 1}. {d.label}
              <span className="muted" style={{ marginLeft: 8, fontWeight: 500, fontSize: 12 }}>
                Max {d.maxWeight}
              </span>
            </div>
            <ul
              className="muted"
              style={{ margin: "0 0 10px", paddingLeft: 18, fontSize: 12 }}
            >
              {d.criteria.map((c) => (
                <li key={c} style={{ marginBottom: 4 }}>
                  {c}
                </li>
              ))}
            </ul>

            <label style={{ display: "grid", gap: 4, marginBottom: 8, fontSize: 13 }}>
              Score (0–{d.maxWeight})
              <input
                type="number"
                min={0}
                max={d.maxWeight}
                step={1}
                {...register(scorePath as any, {
                  required: true,
                  valueAsNumber: true,
                  min: 0,
                  max: d.maxWeight,
                })}
                disabled={completed}
                style={{ maxWidth: 120 }}
              />
            </label>

            <div style={{ fontSize: 13, marginBottom: 4, fontWeight: 600 }}>
              Defect tag (if any)
            </div>
            <div style={{ display: "grid", gap: 6, marginBottom: 8 }}>
              {d.errors.map((e) => {
                const errPath = `${base}.errors.${e.key}`;
                return (
                  <label
                    key={e.key}
                    style={{
                      display: "flex",
                      gap: 8,
                      alignItems: "center",
                      fontSize: 13,
                    }}
                  >
                    <input
                      type="checkbox"
                      {...register(errPath as any)}
                      disabled={completed}
                    />
                    <span>{e.label}</span>
                  </label>
                );
              })}
            </div>

            <label style={{ display: "grid", gap: 4, fontSize: 13 }}>
              Remarks
              <textarea
                rows={2}
                {...register(`${base}.remarks` as any)}
                disabled={completed}
                placeholder="Optional notes for this dimension"
              />
            </label>
          </FieldAnchor>
        );
      })}

      <FieldAnchor
        id="l5-autoFail"
        error={hasError("l5-autoFail")}
        style={{
          marginBottom: 12,
          padding: 10,
          border: "1px solid #f9a8d4",
          borderRadius: 8,
          background: "#fdf2f8",
        }}
      >
        <strong>Critical auto-fail</strong>
        <p className="muted" style={{ fontSize: 12, margin: "6px 0 10px" }}>
          {LEVEL5_AUTO_FAIL_CRITERIA}
        </p>
        <fieldset style={{ border: 0, padding: 0, margin: 0 }}>
          <legend style={{ fontSize: 13, fontWeight: 600 }}>
            Apply auto-fail (report score = 0)?
          </legend>
          <label style={{ marginRight: 12, fontSize: 13 }}>
            <input
              type="radio"
              value="yes"
              {...register("level5.autoFail" as any, { required: true })}
              disabled={completed}
            />{" "}
            Yes
          </label>
          <label style={{ fontSize: 13 }}>
            <input
              type="radio"
              value="no"
              {...register("level5.autoFail" as any, { required: true })}
              disabled={completed}
            />{" "}
            No
          </label>
        </fieldset>
        <label style={{ display: "grid", gap: 4, marginTop: 8, fontSize: 13 }}>
          Auto-fail remarks
          <textarea
            rows={2}
            {...register("level5.autoFailRemarks" as any)}
            disabled={completed}
            placeholder="Required if auto-fail is Yes (recommended)"
          />
        </label>
      </FieldAnchor>

      <div className="grading-metrics" style={{ marginTop: 8 }}>
        Report score:{" "}
        <strong>
          {score.autoFail ? 0 : score.reportScore}
        </strong>
        <span className="muted" style={{ marginLeft: 8, fontSize: 12 }}>
          / {LEVEL5_MAX_TOTAL}
          {score.autoFail
            ? " (auto-fail)"
            : ` · dimension sum ${score.dimensionSum}`}
        </span>
      </div>
    </div>
  );
}

type Props = {
  parsed: AiParsedData;
  register: UseFormRegister<GradingForm>;
  watch: UseFormWatch<GradingForm>;
  setValue: UseFormSetValue<GradingForm>;
  handleSubmit: UseFormHandleSubmit<GradingForm>;
  onSubmit: (v: GradingForm) => void;
  onInvalid?: () => void;
  errors: FieldErrors<GradingForm>;
  isValid: boolean;
  incompleteMessages?: string[];
  completed: boolean;
  canSubmit: boolean;
  submitting?: boolean;
  /** Categorical / discrepancy paths to pink-highlight */
  highlightPaths?: Set<string>;
  discrepancySolvePaths?: Set<string>;
  showDiscrepancySolve?: boolean;
  onToggleDiscrepancySolve?: (path: string | string[]) => void;
  formTitle?: string;
  hideSubmit?: boolean;
  domPrefix?: string;
  hideLiveMetrics?: boolean;
  /** When set, Level 1–3 inputs outside pink discrepancy blocks are not editable. */
  lockToHighlights?: boolean;
  /** Server-side reasons the form could not be submitted. Shown above Submit. */
  submitBlockers?: string[];
};

export function GradingFormPanel({
  parsed,
  register,
  watch,
  setValue,
  handleSubmit,
  onSubmit,
  onInvalid,
  isValid,
  incompleteMessages = [],
  completed,
  canSubmit,
  submitting = false,
  highlightPaths,
  discrepancySolvePaths,
  showDiscrepancySolve = false,
  onToggleDiscrepancySolve,
  formTitle,
  hideSubmit = false,
  domPrefix = "",
  hideLiveMetrics = false,
  lockToHighlights = false,
  submitBlockers = [],
}: Props) {
  const l1 = parsed.level1;
  const l2 = parsed.level2;
  const formRef = useRef<HTMLFormElement>(null);
  const blockerRef = useRef<HTMLDivElement>(null);
  const jumpToField = (fieldId: string) => {
    const id = domPrefix ? `${domPrefix}-${fieldId}` : fieldId;
    scrollToGradingField(id, formRef.current);
  };
  const [showErrors, setShowErrors] = useState(false);

  const watchedStructures = watch("level1.structures");
  const watchedInstruments = watch("level1.instruments");
  const formSnapshot = watch();

  const incompleteFields = useMemo(
    () => getGradingIncompleteFields(formSnapshot, parsed),
    [formSnapshot, parsed],
  );
  const errorIds = useMemo(() => {
    if (!showErrors) return new Set<string>();
    return new Set(incompleteFields.map((f) => f.id));
  }, [showErrors, incompleteFields]);
  const hasError = (id: string) => errorIds.has(id);
  const isHot = (path: string) => Boolean(highlightPaths?.has(path));
  /** Follow-up inputs sit outside the pink question. Unlock them when that question is being adjudicated. */
  const followUpStyle = (active: boolean): CSSProperties | undefined =>
    lockToHighlights && active ? { pointerEvents: "auto" } : undefined;
  /**
   * Offered on every scored question, not only where the first two graders
   * disagreed — the tiebreaker may object to an answer they both gave.
   * Follow-up fields are excluded: flagging the parent question already carries
   * them along (see relatedDiscrepancyPaths), and an expert who answered
   * "correct" has no value to submit for them.
   */
  function DiscSolve({ path }: { path: string }) {
    if (!showDiscrepancySolve || !onToggleDiscrepancySolve) return null;
    if (path.endsWith(".incorrectReason") || path.endsWith(".phaseErrorType")) return null;
    return (
      <DiscrepancySolveRadio
        selected={Boolean(discrepancySolvePaths?.has(path))}
        onToggle={() => onToggleDiscrepancySolve(path)}
      />
    );
  }

  /** One DiscSolve control for Level 2 categorical phase fields (not timing). */
  function PhaseDiscSolve({ phaseIndex }: { phaseIndex: number }) {
    if (!showDiscrepancySolve || !onToggleDiscrepancySolve) return null;
    const paths = [
      `level2.phases.${phaseIndex}.segmentationCorrect`,
      `level2.phases.${phaseIndex}.contentCorrect`,
    ];
    const selected = paths.some((p) => Boolean(discrepancySolvePaths?.has(p)));
    return (
      <DiscrepancySolveRadio
        selected={selected}
        onToggle={() => {
          if (selected) {
            onToggleDiscrepancySolve(
              paths.filter((p) => discrepancySolvePaths?.has(p)),
            );
          } else {
            const hot = paths.filter((p) => isHot(p));
            onToggleDiscrepancySolve(hot.length > 0 ? hot : paths);
          }
        }}
      />
    );
  }

  const structureWrong = countIncorrectItems(watchedStructures);
  const instrumentWrong = countIncorrectItems(watchedInstruments);

  useEffect(() => {
    if (completed) return;
    setValue("level1.wrongStructuresCount", structureWrong, {
      shouldValidate: true,
      shouldDirty: true,
    });
  }, [structureWrong, setValue, completed]);

  useEffect(() => {
    if (completed) return;
    setValue("level1.wrongInstrumentsCount", instrumentWrong, {
      shouldValidate: true,
      shouldDirty: true,
    });
  }, [instrumentWrong, setValue, completed]);

  const watchedMissedInstruments = watch("level1.missedInstruments") ?? [""];
  const watchedMissedPhases = watch("level2.missedPhases") ?? [""];

  useEffect(() => {
    if (completed) return;
    const n = filledStringList(watchedMissedInstruments).length;
    setValue("level1.missedInstrumentsCount", n, {
      shouldValidate: true,
      shouldDirty: true,
    });
  }, [watchedMissedInstruments, setValue, completed]);

  useEffect(() => {
    if (completed) return;
    const n = filledStringList(watchedMissedPhases).length;
    setValue("level2.missedPhasesCount", n, {
      shouldValidate: true,
      shouldDirty: true,
    });
  }, [watchedMissedPhases, setValue, completed]);

  const blockerKey = submitBlockers.join("\n");
  const showMissing = !completed && showErrors && incompleteFields.length > 0;
  const showBlockers = showMissing || submitBlockers.length > 0;

  useEffect(() => {
    if (!showBlockers) return;
    const timer = window.setTimeout(() => {
      blockerRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
    }, 60);
    return () => window.clearTimeout(timer);
  }, [showBlockers, blockerKey]);

  const metrics = buildLevel1LiveMetrics(formSnapshot);

  function revealMissingAndJump(values?: GradingForm) {
    const missing = getGradingIncompleteFields(values ?? formSnapshot, parsed);
    if (missing.length > 0) {
      setShowErrors(true);
      onInvalid?.();
    } else {
      setShowErrors(false);
    }
    return missing;
  }

  function handleValidationFail() {
    revealMissingAndJump();
  }

  function handleValidSubmit(values: GradingForm) {
    const missing = revealMissingAndJump(values);
    if (missing.length > 0) return;
    onSubmit(values);
  }

  function onClickSubmit() {
    if (completed || !canSubmit || submitting) return;
    const missing = revealMissingAndJump();
    if (missing.length > 0) return;
    void handleSubmit(handleValidSubmit, handleValidationFail)();
  }

  const submitBlockerList = showBlockers ? (
    <div
      ref={blockerRef}
      className="notice notice-danger"
      style={{ borderWidth: 2, borderColor: "#e11d48", marginBottom: 10 }}
    >
      <div style={{ fontWeight: 700, marginBottom: 6, color: "#be123c" }}>
        无法提交
      </div>
      <ul style={{ margin: 0, paddingLeft: 18, maxHeight: 220, overflow: "auto" }}>
        {submitBlockers.map((message) => (
          <li key={message} style={{ marginBottom: 4 }}>
            {message}
          </li>
        ))}
        {showMissing
          ? incompleteFields.map((m) => (
              <li key={m.id} style={{ marginBottom: 4 }}>
                <button
                  type="button"
                  onClick={() => jumpToField(m.id)}
                  style={{
                    border: 0,
                    background: "transparent",
                    color: "#be123c",
                    textDecoration: "underline",
                    cursor: "pointer",
                    padding: 0,
                    font: "inherit",
                    textAlign: "left",
                  }}
                >
                  {m.message}
                </button>
              </li>
            ))
          : null}
      </ul>
    </div>
  ) : null;

  return (
    <FormDomPrefixContext.Provider value={domPrefix}>
    <form
      ref={formRef}
      id={gradingFieldDomId(domPrefix ? `${domPrefix}-form-root` : "form-root")}
      onSubmit={(e) => {
        e.preventDefault();
        onClickSubmit();
      }}
      style={{ opacity: completed ? 0.7 : 1 }}
    >
      {formTitle ? (
        <div
          className="section-title"
          data-align-key="form-title"
          style={{
            fontSize: 15,
            marginBottom: 10,
            paddingBottom: 8,
            borderBottom: "1px solid var(--line)",
          }}
        >
          {formTitle}
        </div>
      ) : null}
      <div style={lockToHighlights ? { pointerEvents: "none" } : undefined}>
      <div className="grading-card">
        <div className="grading-card-title">Level 1 — Perception</div>

        <FieldAnchor
          id="l1-procedureType"
          error={hasError("l1-procedureType")}
          highlight={isHot("level1.procedureTypeCorrect")}
          className="grading-sub"
        >
          <DiscSolve path="level1.procedureTypeCorrect" />
          <div style={{ fontSize: 13, color: "var(--muted)", marginBottom: 6 }}>Procedure Type</div>
          <div style={{ fontWeight: 700, fontSize: 15, marginBottom: 8, color: "var(--ink)" }}>
            AI: {l1.procedureType || "—"}
          </div>
          <CorrectIncorrect
            legend="Correct / Incorrect"
            name="level1.procedureTypeCorrect"
            register={register}
            setValue={setValue}
            watch={watch}
            disabled={completed}
            onCorrectChange={(v) => {
              if (v === "correct") {
                setValue("level1.procedureTypeCorrection", "", { shouldValidate: true });
              }
            }}
          />
          {watch("level1.procedureTypeCorrect") === "incorrect" ? (
            <FieldAnchor
              id="l1-procedureType-correction"
              error={hasError("l1-procedureType-correction")}
              style={{ marginTop: 8 }}
            >
              <label style={{ display: "grid", gap: 4, fontSize: 13 }}>
                Correct procedure type
                <input
                  type="text"
                  {...register("level1.procedureTypeCorrection", { required: true })}
                  disabled={completed}
                  placeholder="Enter the correct procedure type"
                  style={{
                    padding: 10,
                    border: hasError("l1-procedureType-correction")
                      ? "1px solid var(--danger-line)"
                      : undefined,
                  }}
                />
              </label>
            </FieldAnchor>
          ) : null}
        </FieldAnchor>

        <div className="grading-section-title">
          Anatomical and Pathological Structures
          {l1.totalStructures != null ? ` (Total: ${l1.totalStructures})` : ""}
        </div>
        {l1.structures.map((s, i) => {
          const isIncorrect = watchedStructures?.[i]?.correct === "incorrect";
          const structErr =
            hasError(`l1-structure-${i}`) || hasError(`l1-structure-${i}-reason`);
          return (
            <FieldAnchor
              key={i}
              id={`l1-structure-${i}`}
              error={structErr}
              highlight={
                isHot(`level1.structures.${i}.correct`) ||
                isHot(`level1.structures.${i}.incorrectReason`)
              }
              className="grading-sub"
            >
              <DiscSolve path={`level1.structures.${i}.correct`} />
              <div style={{ fontWeight: 600, fontSize: 14, marginBottom: 6 }}>{s.name}</div>
              <CorrectIncorrect
                legend="Structure Correct / Incorrect"
                name={`level1.structures.${i}.correct`}
                register={register}
                setValue={setValue}
                watch={watch}
                disabled={completed}
                onCorrectChange={(v) => {
                  if (v === "correct") {
                    setValue(`level1.structures.${i}.incorrectReason` as any, "", {
                      shouldValidate: true,
                    });
                    setValue(`level1.structures.${i}.expertCorrection` as any, "", {
                      shouldValidate: true,
                    });
                  }
                }}
              />
              {isIncorrect ? (
                <div id={gradingFieldDomId(`l1-structure-${i}-reason`)}>
                  <IncorrectReasonRadios
                    name={`level1.structures.${i}.incorrectReason`}
                    register={register}
                    disabled={completed}
                    required
                  />
                </div>
              ) : null}
              {isIncorrect &&
              watchedStructures?.[i]?.incorrectReason === "misrecognition_present" ? (
                <FieldAnchor
                  id={`l1-structure-${i}-correction`}
                  error={hasError(`l1-structure-${i}-correction`)}
                  style={{ marginTop: 8 }}
                >
                  <label style={{ display: "grid", gap: 4, fontSize: 13 }}>
                    Correct structure name
                    <input
                      type="text"
                      {...register(`level1.structures.${i}.expertCorrection` as any, {
                        required: true,
                      })}
                      disabled={completed}
                      placeholder="Enter the correct structure name"
                      style={{
                        padding: 10,
                        border: hasError(`l1-structure-${i}-correction`)
                          ? "1px solid var(--danger-line)"
                          : undefined,
                      }}
                    />
                  </label>
                </FieldAnchor>
              ) : null}
            </FieldAnchor>
          );
        })}

        <label style={{ display: "grid", gap: 4, marginTop: 10 }}>
          Number of wrong structures
          <input
            type="number"
            value={structureWrong}
            readOnly
            disabled={completed}
            style={{ padding: 10, background: "#f3f4f6" }}
          />
        </label>
        <input
          type="hidden"
          {...register("level1.wrongStructuresCount", {
            required: true,
            valueAsNumber: true,
          })}
        />

        <div className="grading-metrics" hidden={hideLiveMetrics} style={hideLiveMetrics ? { display: "none" } : undefined}>
          <div style={{ fontWeight: 700, marginBottom: 4 }}>
            Anatomical Structures detection
          </div>
          <div>
            Precision: <strong>{formatMetric(metrics.structures.precision)}</strong>
            <span style={{ color: "var(--muted)", marginLeft: 8, fontSize: 12 }}>
              (= correct / total)
            </span>
          </div>
          <div>
            Hallucination rate:{" "}
            <strong>{formatMetric(metrics.structures.hallucinationRate)}</strong>
            <span style={{ color: "var(--muted)", marginLeft: 8, fontSize: 12 }}>
              (= hallucination / total)
            </span>
          </div>
          <div>
            Misrecognition rate:{" "}
            <strong>{formatMetric(metrics.structures.misrecognitionRate)}</strong>
            <span style={{ color: "var(--muted)", marginLeft: 8, fontSize: 12 }}>
              (= misrecognition / total)
            </span>
          </div>
        </div>

        <div className="grading-section-title">
          Instrument Inventory
          {l1.totalInstruments != null ? ` (Total: ${l1.totalInstruments})` : ""}
        </div>
        {l1.instruments.map((inst, i) => {
          const isIncorrect = watchedInstruments?.[i]?.correct === "incorrect";
          const instErr =
            hasError(`l1-instrument-${i}`) || hasError(`l1-instrument-${i}-reason`);
          return (
            <FieldAnchor
              key={i}
              id={`l1-instrument-${i}`}
              error={instErr}
              highlight={
                isHot(`level1.instruments.${i}.correct`) ||
                isHot(`level1.instruments.${i}.incorrectReason`)
              }
              className="grading-sub"
            >
              <DiscSolve path={`level1.instruments.${i}.correct`} />
              <div style={{ fontWeight: 600, fontSize: 14, marginBottom: 6 }}>{inst.name}</div>
              <CorrectIncorrect
                legend="Instrument Correct / Incorrect"
                name={`level1.instruments.${i}.correct`}
                register={register}
                setValue={setValue}
                watch={watch}
                disabled={completed}
                onCorrectChange={(v) => {
                  if (v === "correct") {
                    setValue(`level1.instruments.${i}.incorrectReason` as any, "", {
                      shouldValidate: true,
                    });
                    setValue(`level1.instruments.${i}.expertCorrection` as any, "", {
                      shouldValidate: true,
                    });
                  }
                }}
              />
              {isIncorrect ? (
                <div id={gradingFieldDomId(`l1-instrument-${i}-reason`)}>
                  <IncorrectReasonRadios
                    name={`level1.instruments.${i}.incorrectReason`}
                    register={register}
                    disabled={completed}
                    required
                  />
                </div>
              ) : null}
              {isIncorrect &&
              watchedInstruments?.[i]?.incorrectReason === "misrecognition_present" ? (
                <FieldAnchor
                  id={`l1-instrument-${i}-correction`}
                  error={hasError(`l1-instrument-${i}-correction`)}
                  style={{ marginTop: 8 }}
                >
                  <label style={{ display: "grid", gap: 4, fontSize: 13 }}>
                    Correct instrument name
                    <input
                      type="text"
                      {...register(`level1.instruments.${i}.expertCorrection` as any, {
                        required: true,
                      })}
                      disabled={completed}
                      placeholder="Enter the correct instrument name"
                      style={{
                        padding: 10,
                        border: hasError(`l1-instrument-${i}-correction`)
                          ? "1px solid var(--danger-line)"
                          : undefined,
                      }}
                    />
                  </label>
                </FieldAnchor>
              ) : null}
            </FieldAnchor>
          );
        })}

        <label style={{ display: "grid", gap: 4, marginTop: 10 }}>
          Number of wrong instruments
          <input
            type="number"
            value={instrumentWrong}
            readOnly
            disabled={completed}
            style={{ padding: 10, background: "#f3f4f6" }}
          />
        </label>
        <input
          type="hidden"
          {...register("level1.wrongInstrumentsCount", {
            required: true,
            valueAsNumber: true,
          })}
        />

        <FieldAnchor
          id="l1-missedInstruments"
          error={hasError("l1-missedInstruments")}
          highlight={isHot("level1.missedInstrumentsCount")}
          style={{ marginTop: 8, padding: 8, borderRadius: 8 }}
        >
          <DiscSolve path="level1.missedInstrumentsCount" />
          <MissedItemsField
            label="Missed instruments (not listed by AI)"
            values={watchedMissedInstruments}
            disabled={completed}
            error={hasError("l1-missedInstruments")}
            countLabel="Missed instrument count"
            onChange={(next) => {
              setValue("level1.missedInstruments", next, {
                shouldValidate: true,
                shouldDirty: true,
              });
            }}
          />
          <input
            type="hidden"
            {...register("level1.missedInstrumentsCount", {
              valueAsNumber: true,
            })}
          />
        </FieldAnchor>

        <div className="grading-metrics" hidden={hideLiveMetrics} style={hideLiveMetrics ? { display: "none" } : undefined}>
          <div style={{ fontWeight: 700, marginBottom: 4 }}>Instrument Inventory</div>
          <div>
            Precision: <strong>{formatMetric(metrics.instruments.precision)}</strong>
            <span style={{ color: "var(--muted)", marginLeft: 8, fontSize: 12 }}>
              (= correct / total)
            </span>
          </div>
          <div>
            Hallucination rate:{" "}
            <strong>{formatMetric(metrics.instruments.hallucinationRate)}</strong>
            <span style={{ color: "var(--muted)", marginLeft: 8, fontSize: 12 }}>
              (= hallucination / total)
            </span>
          </div>
          <div>
            Misrecognition rate:{" "}
            <strong>{formatMetric(metrics.instruments.misrecognitionRate)}</strong>
            <span style={{ color: "var(--muted)", marginLeft: 8, fontSize: 12 }}>
              (= misrecognition / total)
            </span>
          </div>
          <div>
            Recall: <strong>{formatMetric(metrics.instruments.recall)}</strong>
          </div>
          <div>
            F1: <strong>{formatMetric(metrics.instruments.f1)}</strong>
          </div>
        </div>

        <div className="grading-section-title">Spatial Positioning</div>
        <FieldAnchor
          id="l1-spatial"
          error={hasError("l1-spatial")}
          highlight={isHot("level1.spatialPositioningCorrect")}
          className="grading-sub"
        >
          <DiscSolve path="level1.spatialPositioningCorrect" />
          {l1.spatialPositioning ? (
            <div style={{ fontSize: 13, color: "#444", marginBottom: 8 }}>
              AI: {l1.spatialPositioning}
            </div>
          ) : null}
          <CorrectIncorrect
            legend="Spatial Positioning Correct / Incorrect"
            name="level1.spatialPositioningCorrect"
            register={register}
            setValue={setValue}
            watch={watch}
            disabled={completed}
            onCorrectChange={(v) => {
              if (v === "correct") {
                setValue("level1.spatialPositioningCorrection", "", {
                  shouldValidate: true,
                });
              }
            }}
          />
          {watch("level1.spatialPositioningCorrect") === "incorrect" ? (
            <FieldAnchor
              id="l1-spatial-correction"
              error={hasError("l1-spatial-correction")}
              style={{ marginTop: 8 }}
            >
              <label style={{ display: "grid", gap: 4, fontSize: 13 }}>
                Correct spatial positioning
                <textarea
                  rows={2}
                  {...register("level1.spatialPositioningCorrection", { required: true })}
                  disabled={completed}
                  placeholder="Enter the correct spatial positioning"
                  style={{
                    padding: 10,
                    border: hasError("l1-spatial-correction")
                      ? "1px solid var(--danger-line)"
                      : undefined,
                  }}
                />
              </label>
            </FieldAnchor>
          ) : null}
        </FieldAnchor>
      </div>

      <div className="grading-card">
        <div className="grading-card-title">
          Level 2 — Workflow
          {l2.totalPhases != null ? ` · ${l2.totalPhases} phases` : ""}
        </div>
        {l2.phases.map((p, i) => {
          const phaseWatch = watch(`level2.phases.${i}`);
          const timingIncorrect = phaseWatch?.segmentationCorrect === "incorrect";
          const contentIncorrect = phaseWatch?.contentCorrect === "incorrect";
          const effTimes = effectivePhaseTrueTimes(phaseWatch, p);
          const phaseIoU = formatIoU(
            temporalIoU(p.aiStartTime, p.aiEndTime, effTimes.start, effTimes.end),
          );

          return (
            <div
              key={i}
              data-align-key={`l2-phase-block-${i}`} id={gradingFieldDomId(domPrefix ? `${domPrefix}-l2-phase-${i}` : `l2-phase-${i}`)}
              className={`grading-sub${
                hasError(`l2-phase-${i}-timing`) ||
                hasError(`l2-phase-${i}-content`) ||
                hasError(`l2-phase-${i}-error`) ||
                hasError(`l2-phase-${i}-trueStart`) ||
                hasError(`l2-phase-${i}-trueEnd`)
                  ? " grading-error"
                  : ""
              }`}
            >
              <PhaseDiscSolve phaseIndex={i} />
              <div style={{ fontWeight: 700, fontSize: 13, color: "var(--accent-deep)" }}>
                AI: [{p.aiStartTime} → {p.aiEndTime}]
              </div>
              <div style={{ fontSize: 14, margin: "6px 0 10px", color: "var(--ink-soft)", lineHeight: 1.5 }}>
                {p.description}
              </div>

              <FieldAnchor
                id={`l2-phase-${i}-timing`}
                error={hasError(`l2-phase-${i}-timing`)}
                highlight={isHot(`level2.phases.${i}.segmentationCorrect`)}
                style={{ padding: 6, borderRadius: 8, marginBottom: 4 }}
              >
                <CorrectIncorrect
                  legend="Is the segmentation (timing) correct?"
                  name={`level2.phases.${i}.segmentationCorrect`}
                  register={register}
                  setValue={setValue}
                  watch={watch}
                  disabled={completed}
                  onCorrectChange={(v) => {
                    // Correct ⇒ the true interval is exactly the AI interval.
                    if (v === "correct") {
                      setValue(
                        `level2.phases.${i}.trueStartTime` as any,
                        p.aiStartTime,
                        { shouldValidate: true },
                      );
                      setValue(
                        `level2.phases.${i}.trueEndTime` as any,
                        p.aiEndTime,
                        { shouldValidate: true },
                      );
                    }
                  }}
                />
              </FieldAnchor>

              {timingIncorrect ? (
                <div className="notice notice-info" style={{ marginTop: 8, marginBottom: 0 }}>
                  Timing is incorrect — please enter the correct <strong>True Start</strong> and{" "}
                  <strong>True End</strong> below (format <strong>HH:MM:SS</strong>, End must be
                  later than Start).
                </div>
              ) : null}

              <FieldAnchor
                id={`l2-phase-${i}-content`}
                error={hasError(`l2-phase-${i}-content`)}
                highlight={isHot(`level2.phases.${i}.contentCorrect`)}
                style={{ marginTop: 10, padding: 6, borderRadius: 8 }}
              >
                <CorrectIncorrect
                  legend="Is the segmentation content correct?"
                  name={`level2.phases.${i}.contentCorrect`}
                  register={register}
                  setValue={setValue}
                  watch={watch}
                  disabled={completed}
                  onCorrectChange={(v) => {
                    if (v === "correct") {
                      setValue(`level2.phases.${i}.phaseErrorType` as any, "", {
                        shouldValidate: true,
                      });
                      setValue(
                        `level2.phases.${i}.expertCorrectDescription` as any,
                        "",
                        { shouldValidate: true },
                      );
                    }
                  }}
                />
              </FieldAnchor>

              {contentIncorrect ? (
                <FieldAnchor
                  id={`l2-phase-${i}-error`}
                  error={hasError(`l2-phase-${i}-error`)}
                  highlight={isHot(`level2.phases.${i}.phaseErrorType`)}
                  className="grading-reason"
                  style={followUpStyle(
                    isHot(`level2.phases.${i}.contentCorrect`) ||
                      isHot(`level2.phases.${i}.phaseErrorType`) ||
                      isHot(`level2.phases.${i}.expertCorrectDescription`),
                  )}
                >
                  <div style={{ fontSize: 12, fontWeight: 700, color: "var(--warn)" }}>
                    Error type
                  </div>
                  {(
                    [
                      ["hallucination_absent", "hallucination"],
                      ["misrecognition_present", "misrecognition"],
                    ] as const
                  ).map(([value, label], idx) => {
                    const reg =
                      idx === 0
                        ? register(`level2.phases.${i}.phaseErrorType` as any, {
                            validate: (v, formValues) => {
                              const content =
                                formValues?.level2?.phases?.[i]?.contentCorrect;
                              if (content !== "incorrect") return true;
                              return (
                                v === "hallucination_absent" ||
                                v === "misrecognition_present" ||
                                "Please select an error type"
                              );
                            },
                          })
                        : register(`level2.phases.${i}.phaseErrorType` as any);
                    return (
                      <label
                        key={value}
                        style={{
                          display: "flex",
                          gap: 8,
                          alignItems: "flex-start",
                          fontSize: 13,
                        }}
                      >
                        <input
                          type="radio"
                          value={value}
                          {...reg}
                          disabled={completed}
                          style={{ marginTop: 2 }}
                        />
                        <span>{label}</span>
                      </label>
                    );
                  })}
                </FieldAnchor>
              ) : (
                <input
                  type="hidden"
                  {...register(`level2.phases.${i}.phaseErrorType` as any, {
                    validate: (v, formValues) => {
                      const content =
                        formValues?.level2?.phases?.[i]?.contentCorrect;
                      if (content !== "incorrect") return true;
                      return (
                        v === "hallucination_absent" ||
                        v === "misrecognition_present" ||
                        "Please select an error type"
                      );
                    },
                  })}
                />
              )}

              {contentIncorrect &&
              phaseWatch?.phaseErrorType === "misrecognition_present" ? (
                <FieldAnchor
                  id={`l2-phase-${i}-correction`}
                  error={hasError(`l2-phase-${i}-correction`)}
                  style={{
                    marginTop: 8,
                    ...followUpStyle(
                      isHot(`level2.phases.${i}.contentCorrect`) ||
                        isHot(`level2.phases.${i}.phaseErrorType`) ||
                        isHot(`level2.phases.${i}.expertCorrectDescription`),
                    ),
                  }}
                >
                  <label style={{ display: "grid", gap: 4, fontSize: 13 }}>
                    Correct phase description
                    <textarea
                      rows={2}
                      {...register(
                        `level2.phases.${i}.expertCorrectDescription` as any,
                        { required: true },
                      )}
                      disabled={completed}
                      placeholder="Enter the correct description for this phase"
                      style={{
                        padding: 10,
                        border: hasError(`l2-phase-${i}-correction`)
                          ? "1px solid var(--danger-line)"
                          : undefined,
                      }}
                    />
                  </label>
                </FieldAnchor>
              ) : null}

              <FieldAnchor
                id={`l2-phase-${i}-trueStart`}
                error={hasError(`l2-phase-${i}-trueStart`)}
                style={{
                  marginTop: 8,
                  padding: 6,
                  borderRadius: 6,
                  ...followUpStyle(
                    timingIncorrect &&
                      (isHot(`level2.phases.${i}.segmentationCorrect`) ||
                        isHot(`level2.phases.${i}.trueStartTime`) ||
                        isHot(`level2.phases.${i}.trueEndTime`)),
                  ),
                }}
              >
                <label style={{ display: "grid", gap: 4 }}>
                  True Start (HH:MM:SS)
                  {timingIncorrect ? " — please adjust" : " — equals AI time (segmentation correct)"}
                  <input
                    placeholder="00:00:00"
                    inputMode="numeric"
                    autoComplete="off"
                    {...(() => {
                      const field = `level2.phases.${i}.trueStartTime` as const;
                      const reg = register(field, {
                        validate: (v, formValues) =>
                          formValues?.level2?.phases?.[i]?.segmentationCorrect !==
                            "incorrect" ||
                          TIME_RE.test(v) ||
                          "Use HH:MM:SS",
                      });
                      return {
                        ...reg,
                        onBlur: (e: React.FocusEvent<HTMLInputElement>) => {
                          const n = normalizeTimeInput(e.target.value);
                          if (n !== e.target.value) {
                            setValue(field, n, { shouldValidate: true });
                          }
                          return reg.onBlur(e);
                        },
                      };
                    })()}
                    disabled={completed}
                    readOnly={!timingIncorrect}
                    style={{
                      padding: 8,
                      ...(!timingIncorrect
                        ? { color: "#64748b", cursor: "not-allowed" }
                        : {}),
                      border: hasError(`l2-phase-${i}-trueStart`)
                        ? "1px solid var(--danger-line)"
                        : timingIncorrect
                          ? "1px solid rgba(42, 122, 114, 0.45)"
                          : undefined,
                      background: hasError(`l2-phase-${i}-trueStart`)
                        ? "var(--danger-bg)"
                        : timingIncorrect
                          ? "var(--accent-mist)"
                          : "#f1f5f9",
                    }}
                  />
                </label>
              </FieldAnchor>
              <FieldAnchor
                id={`l2-phase-${i}-trueEnd`}
                error={hasError(`l2-phase-${i}-trueEnd`)}
                style={{
                  marginTop: 8,
                  padding: 6,
                  borderRadius: 6,
                  ...followUpStyle(
                    timingIncorrect &&
                      (isHot(`level2.phases.${i}.segmentationCorrect`) ||
                        isHot(`level2.phases.${i}.trueStartTime`) ||
                        isHot(`level2.phases.${i}.trueEndTime`)),
                  ),
                }}
              >
                <label style={{ display: "grid", gap: 4 }}>
                  True End (HH:MM:SS)
                  {timingIncorrect ? " — please adjust" : " — equals AI time (segmentation correct)"}
                  <input
                    placeholder="00:00:00"
                    inputMode="numeric"
                    autoComplete="off"
                    {...(() => {
                      const field = `level2.phases.${i}.trueEndTime` as const;
                      const reg = register(field, {
                        validate: (v, formValues) => {
                          const ph = formValues?.level2?.phases?.[i];
                          if (ph?.segmentationCorrect !== "incorrect") return true;
                          if (!TIME_RE.test(v)) return "Use HH:MM:SS";
                          const s = timeToSeconds(ph?.trueStartTime ?? "");
                          const e = timeToSeconds(v);
                          if (s != null && e != null && e <= s) {
                            return "End must be later than Start";
                          }
                          return true;
                        },
                      });
                      return {
                        ...reg,
                        onBlur: (e: React.FocusEvent<HTMLInputElement>) => {
                          const n = normalizeTimeInput(e.target.value);
                          if (n !== e.target.value) {
                            setValue(field, n, { shouldValidate: true });
                          }
                          return reg.onBlur(e);
                        },
                      };
                    })()}
                    disabled={completed}
                    readOnly={!timingIncorrect}
                    style={{
                      padding: 8,
                      ...(!timingIncorrect
                        ? { color: "#64748b", cursor: "not-allowed" }
                        : {}),
                      border: hasError(`l2-phase-${i}-trueEnd`)
                        ? "1px solid var(--danger-line)"
                        : timingIncorrect
                          ? "1px solid rgba(42, 122, 114, 0.45)"
                          : undefined,
                      background: hasError(`l2-phase-${i}-trueEnd`)
                        ? "var(--danger-bg)"
                        : timingIncorrect
                          ? "var(--accent-mist)"
                          : "#f1f5f9",
                    }}
                  />
                </label>
              </FieldAnchor>
              <div style={{ marginTop: 8, fontSize: 13, color: "#334155" }}>
                Phase temporal IoU: <strong>{phaseIoU}</strong>
              </div>
            </div>
          );
        })}

        {(() => {
          const watchedPhases = watch("level2.phases") ?? [];
          const metrics = computeLevel2TemporalMetrics(
            l2.phases.map((p, i) => {
              const eff = effectivePhaseTrueTimes(watchedPhases[i], p);
              return {
                aiStartTime: p.aiStartTime,
                aiEndTime: p.aiEndTime,
                trueStartTime: eff.start,
                trueEndTime: eff.end,
              };
            }),
          );
          const contentMetrics = computeLevel2ContentMetrics(
            watchedPhases.map((phase) => ({
              contentCorrect: phase?.contentCorrect,
              phaseErrorType: phase?.phaseErrorType,
            })),
          );
          return (
            <div className="grading-metrics" hidden={hideLiveMetrics} style={hideLiveMetrics ? { display: "none" } : undefined}>
              <div style={{ fontWeight: 700, marginBottom: 6 }}>
                Level 2 temporal metrics
              </div>
              <div style={{ marginBottom: 8 }}>
                Mean temporal IoU:{" "}
                <strong>{formatIoU(metrics.meanTemporalIoU)}</strong>
              </div>
              <div
                style={{
                  fontSize: 12,
                  color: "var(--muted)",
                  marginBottom: 12,
                  whiteSpace: "pre-wrap",
                  fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
                }}
              >
                {`Formula (per phase):
tIoU = |A ∩ B| / |A ∪ B|
A = [t_AI_start, t_AI_end],  B = [t_true_start, t_true_end]
|A ∩ B| = max(0, min(t_AI_end, t_true_end) − max(t_AI_start, t_true_start))
|A ∪ B| = (t_AI_end − t_AI_start) + (t_true_end − t_true_start) − |A ∩ B|
Mean tIoU = (1/N) Σ_i tIoU_i`}
              </div>

              <div style={{ marginBottom: 8 }}>
                mAP@IoU: <strong>{formatIoU(metrics.mapAtIoU)}</strong>
              </div>
              <div
                style={{
                  fontSize: 12,
                  color: "var(--muted)",
                  marginBottom: 14,
                  whiteSpace: "pre-wrap",
                  fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
                }}
              >
                {`Formula (1:1 phase matching) — src/lib/temporalMetrics.ts
For each threshold τ ∈ {0.50, 0.55, …, 0.95}:
  P(τ) = (# phases with tIoU ≥ τ) / N
mAP@IoU = (1/|T|) Σ_τ P(τ)`}
              </div>

              <div style={{ fontWeight: 700, marginBottom: 6 }}>
                Level 2 content metrics
              </div>
              <div>
                Content accuracy:{" "}
                <strong>{formatMetric(contentMetrics.contentAccuracy)}</strong>
                <span style={{ color: "var(--muted)", marginLeft: 8, fontSize: 12 }}>
                  (= contentCorrect / N)
                </span>
              </div>
              <div>
                Content hallucination rate:{" "}
                <strong>
                  {formatMetric(contentMetrics.contentHallucinationRate)}
                </strong>
                <span style={{ color: "var(--muted)", marginLeft: 8, fontSize: 12 }}>
                  (= hallucination / N)
                </span>
              </div>
              <div>
                Content misrecognition rate:{" "}
                <strong>
                  {formatMetric(contentMetrics.contentMisrecognitionRate)}
                </strong>
                <span style={{ color: "var(--muted)", marginLeft: 8, fontSize: 12 }}>
                  (= misrecognition / N)
                </span>
              </div>
            </div>
          );
        })()}

        <FieldAnchor
          id="l2-missedPhases"
          error={hasError("l2-missedPhases")}
          style={{ marginTop: 10, padding: 8, borderRadius: 8 }}
        >
          <div style={{ fontSize: 13, color: "var(--ink-soft)", marginBottom: 8 }}>
            AI detected missed phases:{" "}
            <strong style={{ color: "var(--ink)" }}>
              {l2.aiMissedPhasesCount == null ? "—" : l2.aiMissedPhasesCount}
            </strong>
          </div>
          {l2.missedStepsEvaluation ? (
            <div style={{ fontSize: 13, color: "var(--ink-soft)", marginBottom: 8, lineHeight: 1.45 }}>
              AI Missed Steps / Phases content: {l2.missedStepsEvaluation}
            </div>
          ) : null}
          <MissedItemsField
            label="Missed phases (not detected by AI)"
            values={watchedMissedPhases}
            disabled={completed}
            error={hasError("l2-missedPhases")}
            countLabel="Missed phase count"
            onChange={(next) => {
              setValue("level2.missedPhases", next, {
                shouldValidate: true,
                shouldDirty: true,
              });
            }}
          />
          <input
            type="hidden"
            {...register("level2.missedPhasesCount", { valueAsNumber: true })}
          />
        </FieldAnchor>
        <FieldAnchor
          id="l2-missedSteps"
          error={hasError("l2-missedSteps")}
          highlight={isHot("level2.missedStepsDetectedCorrect")}
          style={{ marginTop: 10, padding: 8, borderRadius: 8 }}
        >
          <DiscSolve path="level2.missedStepsDetectedCorrect" />
          <CorrectIncorrect
            legend="Is the missed-phase content correct?"
            name="level2.missedStepsDetectedCorrect"
            register={register}
            setValue={setValue}
            watch={watch}
            disabled={completed}
            onCorrectChange={(v) => {
              if (v === "correct") {
                setValue("level2.missedStepsCorrection", "", {
                  shouldValidate: true,
                });
              }
            }}
          />
          {watch("level2.missedStepsDetectedCorrect") === "incorrect" ? (
            <FieldAnchor
              id="l2-missedSteps-correction"
              error={hasError("l2-missedSteps-correction")}
              style={{ marginTop: 8 }}
            >
              <label style={{ display: "grid", gap: 4, fontSize: 13 }}>
                Correct missed-steps content
                <textarea
                  rows={2}
                  {...register("level2.missedStepsCorrection", { required: true })}
                  disabled={completed}
                  placeholder="Describe the correct missed steps / phases"
                  style={{
                    padding: 10,
                    border: hasError("l2-missedSteps-correction")
                      ? "1px solid var(--danger-line)"
                      : undefined,
                  }}
                />
              </label>
            </FieldAnchor>
          ) : null}
        </FieldAnchor>
      </div>

      <div className="grading-card">
        <div className="grading-card-title">Level 3 — Clinical Reasoning</div>

        <div className="grading-sub">
          <div style={{ fontSize: 13, color: "var(--muted)", marginBottom: 6 }}>
            AI — Is the surgery completed?:{" "}
            <strong style={{ color: "var(--ink)" }}>
              {parsed.level3.surgeryCompleted || "—"}
            </strong>
          </div>
          <div style={{ fontSize: 13, color: "var(--ink-soft)", marginBottom: 6, lineHeight: 1.5 }}>
            <strong>Next Action Prediction:</strong>{" "}
            {parsed.level3.nextActionPrediction || "—"}
          </div>
          <div style={{ fontSize: 13, color: "var(--ink-soft)", lineHeight: 1.5 }}>
            <strong>Clinical Rationale:</strong>{" "}
            {parsed.level3.clinicalRationale || "—"}
          </div>
        </div>

        <FieldAnchor
          id="l3-surgeryCompleted"
          error={hasError("l3-surgeryCompleted")}
          highlight={isHot("level3.surgeryCompleted")}
          style={{ padding: 8, borderRadius: 8, margin: "10px 0" }}
        >
          <DiscSolve path="level3.surgeryCompleted" />
          <fieldset style={{ border: 0, padding: 0, margin: 0 }}>
            <legend>Is the surgery completed? (Yes / No)</legend>
            {(() => {
              register("level3.surgeryCompleted", { required: true });
              const htmlName = `${domPrefix || "form"}__level3.surgeryCompleted`;
              const cur = watch("level3.surgeryCompleted");
              return (
                <>
                  <label style={{ marginRight: 12 }}>
                    <input
                      type="radio"
                      name={htmlName}
                      value="yes"
                      checked={cur === "yes"}
                      disabled={completed}
                      onChange={() =>
                        setValue("level3.surgeryCompleted", "yes", {
                          shouldValidate: true,
                          shouldDirty: true,
                        })
                      }
                    />
                    Yes
                  </label>
                  <label>
                    <input
                      type="radio"
                      name={htmlName}
                      value="no"
                      checked={cur === "no"}
                      disabled={completed}
                      onChange={() =>
                        setValue("level3.surgeryCompleted", "no", {
                          shouldValidate: true,
                          shouldDirty: true,
                        })
                      }
                    />
                    No
                  </label>
                </>
              );
            })()}
          </fieldset>
        </FieldAnchor>

        <div
          className="notice notice-info"
          style={{ margin: "4px 0 10px", fontSize: 13, lineHeight: 1.5 }}
        >
          <strong>Note:</strong> If no further steps are needed (the procedure is
          complete) and the AI also predicts no further steps, mark{" "}
          <strong>Next Action = Correct</strong>,{" "}
          <strong>Nomenclature = Correct</strong> and{" "}
          <strong>Safety Check = Pass</strong>.
        </div>

        <FieldAnchor
          id="l3-nextAction"
          error={hasError("l3-nextAction")}
          highlight={isHot("level3.nextActionAccurate")}
          style={{ padding: 8, borderRadius: 8 }}
        >
          <DiscSolve path="level3.nextActionAccurate" />
          <CorrectIncorrect
            legend="Is the Next Action medically accurate?"
            name="level3.nextActionAccurate"
            register={register}
            setValue={setValue}
            watch={watch}
            disabled={completed}
            onCorrectChange={(v) => {
              if (v === "correct") {
                setValue("level3.nextActionCorrection", "", { shouldValidate: true });
              }
            }}
          />
          {watch("level3.nextActionAccurate") === "incorrect" ? (
            <FieldAnchor
              id="l3-nextAction-correction"
              error={hasError("l3-nextAction-correction")}
              style={{ marginTop: 8 }}
            >
              <label style={{ display: "grid", gap: 4, fontSize: 13 }}>
                Correct next action
                <textarea
                  rows={3}
                  {...register("level3.nextActionCorrection", { required: true })}
                  disabled={completed}
                  placeholder="Enter the medically correct next action"
                  style={{
                    padding: 10,
                    border: hasError("l3-nextAction-correction")
                      ? "1px solid var(--danger-line)"
                      : undefined,
                  }}
                />
              </label>
            </FieldAnchor>
          ) : null}
        </FieldAnchor>
        <FieldAnchor
          id="l3-nomenclature"
          error={hasError("l3-nomenclature")}
          highlight={isHot("level3.nomenclatureStandardized")}
          style={{ marginTop: 10, padding: 8, borderRadius: 8 }}
        >
          <DiscSolve path="level3.nomenclatureStandardized" />
          <CorrectIncorrect
            legend="Is the nomenclature standardized?"
            name="level3.nomenclatureStandardized"
            register={register}
            setValue={setValue}
            watch={watch}
            disabled={completed}
            onCorrectChange={(v) => {
              if (v === "correct") {
                setValue("level3.nomenclatureCorrection", "", {
                  shouldValidate: true,
                });
              }
            }}
          />
          {watch("level3.nomenclatureStandardized") === "incorrect" ? (
            <FieldAnchor
              id="l3-nomenclature-correction"
              error={hasError("l3-nomenclature-correction")}
              style={{ marginTop: 8 }}
            >
              <label style={{ display: "grid", gap: 4, fontSize: 13 }}>
                Correct nomenclature
                <textarea
                  rows={2}
                  {...register("level3.nomenclatureCorrection", { required: true })}
                  disabled={completed}
                  placeholder="Enter the standardized nomenclature"
                  style={{
                    padding: 10,
                    border: hasError("l3-nomenclature-correction")
                      ? "1px solid var(--danger-line)"
                      : undefined,
                  }}
                />
              </label>
            </FieldAnchor>
          ) : null}
        </FieldAnchor>
        <FieldAnchor
          id="l3-safety"
          error={hasError("l3-safety")}
          highlight={isHot("level3.safetyCheckPass")}
          style={{ padding: 8, borderRadius: 8, margin: "10px 0" }}
        >
          <DiscSolve path="level3.safetyCheckPass" />
          <fieldset style={{ border: 0, padding: 0, margin: 0 }}>
            <legend>Safety Check (Pass / Fail)</legend>
            {(() => {
              register("level3.safetyCheckPass", { required: true });
              const htmlName = `${domPrefix || "form"}__level3.safetyCheckPass`;
              const cur = watch("level3.safetyCheckPass");
              return (
                <>
                  <label style={{ marginRight: 12 }}>
                    <input
                      type="radio"
                      name={htmlName}
                      value="pass"
                      checked={cur === "pass"}
                      disabled={completed}
                      onChange={() =>
                        setValue("level3.safetyCheckPass", "pass", {
                          shouldValidate: true,
                          shouldDirty: true,
                        })
                      }
                    />
                    Pass
                  </label>
                  <label>
                    <input
                      type="radio"
                      name={htmlName}
                      value="fail"
                      checked={cur === "fail"}
                      disabled={completed}
                      onChange={() =>
                        setValue("level3.safetyCheckPass", "fail", {
                          shouldValidate: true,
                          shouldDirty: true,
                        })
                      }
                    />
                    Fail
                  </label>
                </>
              );
            })()}
          </fieldset>
        </FieldAnchor>
        <FieldAnchor
          id="l3-notes"
          error={hasError("l3-notes")}
          style={{ padding: 8, borderRadius: 8 }}
        >
          <label style={{ display: "grid", gap: 4 }}>
            Hallucination Notes (If Fail)
            <textarea
              rows={3}
              placeholder="Did the AI recommend anything dangerous/hallucinated? If Pass, you may write N/A"
              {...register("level3.hallucinationNotes", { required: true, minLength: 1 })}
              disabled={completed}
              style={{
                padding: 10,
                border: hasError("l3-notes") ? "1px solid var(--danger-line)" : undefined,
              }}
            />
          </label>
        </FieldAnchor>
      </div>
      </div>

      <div className="grading-card">
        <div className="grading-card-title">
          Level 4 — Skills Evaluation & Grounding Test
        </div>
        <p className="page-lead" style={{ marginBottom: 12, fontSize: 13 }}>
          Score from the surgical video on your own (1–5). Scale anchors are
          under each dimension; do not use the AI score.
        </p>
        {LEVEL4_DIMENSIONS.map((d) => {
          const base = `level4.dimensions.${d.key}`;
          const scoreErr = hasError(`l4-${d.key}-score`);
          return (
            <div
              key={d.key}
              className={`grading-sub${scoreErr ? " grading-error" : ""}`}
            >
              <div style={{ fontWeight: 700 }}>{d.label}</div>
              <ul
                style={{
                  margin: "8px 0 10px",
                  paddingLeft: 18,
                  fontSize: 12,
                  lineHeight: 1.55,
                  color: "var(--ink-soft)",
                }}
              >
                {d.rubrics.map((r) => (
                  <li key={r.score}>
                    <strong>{r.score}:</strong> {r.text}
                  </li>
                ))}
              </ul>
              <FieldAnchor
                id={`l4-${d.key}-score`}
                error={scoreErr}
                style={{ marginBottom: 8, padding: 6, borderRadius: 6 }}
              >
                <label style={{ display: "grid", gap: 6 }}>
                  Expert Given Score (1–5)
                  <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                    {[1, 2, 3, 4, 5].map((n) => (
                      <label key={n} style={{ display: "flex", gap: 4, alignItems: "center" }}>
                        <input
                          type="radio"
                          value={n}
                          {...register(`${base}.expertScore` as any, {
                            required: true,
                            valueAsNumber: true,
                          })}
                          disabled={completed}
                        />
                        {n}
                      </label>
                    ))}
                  </div>
                </label>
              </FieldAnchor>
            </div>
          );
        })}
      </div>

      <Level5Card
        parsedReport={parsed.level5?.report ?? ""}
        register={register}
        watch={watch}
        completed={completed}
        hasError={hasError}
      />

      {submitBlockerList}

      {!hideSubmit ? (
<button
        type="submit"
        disabled={completed || !canSubmit || submitting}
        className="btn btn-primary btn-block"
        style={{ marginTop: 4 }}
      >
        {completed
          ? "Completed"
          : submitting
            ? "Submitting…"
            : !isValid
              ? "Submit (check missing fields)"
              : "Submit"}
      </button>
      ) : null}
    </form>
    </FormDomPrefixContext.Provider>
  );
}
