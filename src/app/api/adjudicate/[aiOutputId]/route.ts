import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { parseJsonSafe, stringifyJson } from "@/lib/json";
import { ADJUDICATOR_SLOT, INITIAL_GRADERS_PER_VIDEO } from "@/lib/graders";
import { ensureAdjudicatorAssignment } from "@/lib/adjudicatorAssign";
import { reconcileDiscrepancyItems } from "@/lib/discrepancyOpen";
import {
  adjudicationBlockerMessage,
  adjudicatorEditablePaths,
  buildAdjudicatorSeed,
  refreshLevel1ItemAggregates,
  settledDiscrepancyToken,
} from "@/lib/adjudicatorDraft";
import {
  compareTokenForPath,
  getCategoricalRaw,
  setCategoricalRaw,
} from "@/lib/categoricalFields";
import {
  buildGradingPayload,
  getGradingIncompleteFields,
  type GradingForm,
} from "@/lib/gradingForm";
import type { AiParsedData } from "@/lib/aiOutputParser";
import { validateLevel2PhaseTimes } from "@/lib/temporalMetrics";

async function loadInitial(aiOutputId: string) {
  const rows = await prisma.taskAssignment.findMany({
    where: {
      aiOutputId,
      graderSlot: { lt: ADJUDICATOR_SLOT },
      status: "COMPLETED",
    },
    include: {
      expert: { select: { expertId: true, name: true } },
      gradingResult: true,
    },
    orderBy: { graderSlot: "asc" },
  });
  return rows.filter((r) => r.gradingResult);
}

export async function GET(
  req: Request,
  { params }: { params: Promise<{ aiOutputId: string }> },
) {
  const { aiOutputId } = await params;
  const expertId = new URL(req.url).searchParams.get("expertId")?.trim();
  if (!expertId) {
    return NextResponse.json({ error: "expertId required" }, { status: 400 });
  }

  const expert = await prisma.expert.findUnique({
    where: { expertId },
    select: { id: true, expertId: true, isFinalAdjudicator: true },
  });
  if (!expert?.isFinalAdjudicator) {
    return NextResponse.json({ error: "只有终评者可以打开终评" }, { status: 403 });
  }

  const ai = await prisma.aiOutput.findUnique({
    where: { id: aiOutputId },
    select: { id: true, videoOutputId: true, parsedData: true },
  });
  if (!ai) return NextResponse.json({ error: "video not found" }, { status: 404 });

  const initial = await loadInitial(ai.id);
  if (initial.length < INITIAL_GRADERS_PER_VIDEO) {
    return NextResponse.json(
      { error: "三名初评者尚未全部完成" },
      { status: 409 },
    );
  }

  await ensureAdjudicatorAssignment(ai.id);
  await reconcileDiscrepancyItems(ai.id, expert.expertId);
  const mine = await prisma.taskAssignment.findFirst({
    where: { aiOutputId: ai.id, expertId: expert.id, graderSlot: ADJUDICATOR_SLOT },
  });
  if (!mine) {
    return NextResponse.json({ error: "终评任务不存在" }, { status: 404 });
  }

  const openItems = await prisma.discrepancyItem.findMany({
    where: { aiOutputId: ai.id, status: "OPEN" },
    select: { fieldPath: true, fieldLabel: true },
    orderBy: { fieldPath: "asc" },
  });
  const openPaths = openItems.map((i) => i.fieldPath);
  const gradings = initial.map((r) =>
    parseJsonSafe(r.gradingResult!.gradingData, {}),
  );
  const seed = buildAdjudicatorSeed(gradings, openPaths);
  const editable = [...adjudicatorEditablePaths(openPaths)];
  const blankPaths = editable.filter((p) => {
    const token = compareTokenForPath(p, getCategoricalRaw(seed, p));
    return token == null && !p.endsWith("Correction") && !p.endsWith("Description") && !p.includes("Time");
  });

  return NextResponse.json({
    aiOutputId: ai.id,
    videoOutputId: ai.videoOutputId,
    parsedData: parseJsonSafe(ai.parsedData, {}),
    taskAssignmentId: mine.id,
    alreadySubmitted: mine.status === "COMPLETED",
    openItems,
    highlightPaths: editable,
    blankPaths,
    seed,
    graders: initial.map((r) => ({
      graderSlot: r.graderSlot,
      expertId: r.expert.expertId,
      name: r.expert.name,
      gradingData: parseJsonSafe(r.gradingResult!.gradingData, {}),
    })),
  });
}

export async function POST(
  req: Request,
  { params }: { params: Promise<{ aiOutputId: string }> },
) {
  const { aiOutputId } = await params;
  const body = await req.json().catch(() => ({}));
  const expertId = String(body?.expertId ?? "").trim();
  const formValues = body?.formValues as GradingForm | undefined;
  if (!expertId || !formValues) {
    return NextResponse.json({ error: "expertId and formValues required" }, { status: 400 });
  }

  const expert = await prisma.expert.findUnique({
    where: { expertId },
    select: { id: true, isFinalAdjudicator: true },
  });
  if (!expert?.isFinalAdjudicator) {
    return NextResponse.json({ error: "只有终评者可以提交终评" }, { status: 403 });
  }

  const ai = await prisma.aiOutput.findUnique({
    where: { id: aiOutputId },
    select: { id: true, parsedData: true },
  });
  if (!ai) return NextResponse.json({ error: "video not found" }, { status: 404 });

  const parsed = parseJsonSafe<AiParsedData>(ai.parsedData, null as any);
  const missing = getGradingIncompleteFields(formValues, parsed);
  if (missing.length > 0) {
    return NextResponse.json(
      { error: `还有 ${missing.length} 项未完成`, missing: missing.slice(0, 8) },
      { status: 400 },
    );
  }

  const initial = await loadInitial(ai.id);
  if (initial.length < INITIAL_GRADERS_PER_VIDEO) {
    return NextResponse.json({ error: "三名初评者尚未全部完成" }, { status: 409 });
  }

  const assignment = await prisma.taskAssignment.findFirst({
    where: { aiOutputId: ai.id, expertId: expert.id, graderSlot: ADJUDICATOR_SLOT },
  });
  if (!assignment) {
    return NextResponse.json({ error: "终评任务不存在" }, { status: 404 });
  }

  let payload: any;
  try {
    payload = buildGradingPayload(formValues, parsed);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: message }, { status: 400 });
  }

  const timeErrors = validateLevel2PhaseTimes(payload?.level2);
  if (timeErrors.length > 0) {
    return NextResponse.json(
      { error: `Invalid Level 2 phase times: ${timeErrors.join("; ")}` },
      { status: 400 },
    );
  }

  const openItems = await prisma.discrepancyItem.findMany({
    where: { aiOutputId: ai.id, status: "OPEN" },
    select: { id: true, fieldPath: true },
  });
  const editable = adjudicatorEditablePaths(openItems.map((i) => i.fieldPath));
  const gradings = initial.map((r) => parseJsonSafe(r.gradingResult!.gradingData, {}));
  const seed = buildAdjudicatorSeed(gradings, [...editable]);
  const finalDoc = structuredClone(seed);
  for (const path of editable) {
    const v = getCategoricalRaw(payload, path);
    if (v !== undefined) setCategoricalRaw(finalDoc, path, v);
  }
  finalDoc.level4 = payload.level4;
  finalDoc.level5 = payload.level5;
  refreshLevel1ItemAggregates(finalDoc);

  const unsettled = openItems.filter(
    (item) => settledDiscrepancyToken(finalDoc, item.fieldPath) == null,
  );
  if (unsettled.length > 0) {
    const reasons = unsettled.map((item) => adjudicationBlockerMessage(item.fieldPath));
    return NextResponse.json(
      { error: "还有分歧项尚未裁定", reasons },
      { status: 400 },
    );
  }

  const gradingData = stringifyJson(finalDoc);
  await prisma.gradingResult.upsert({
    where: { taskAssignmentId: assignment.id },
    update: { gradingData, submittedAt: new Date() },
    create: {
      taskAssignmentId: assignment.id,
      expertId: expert.id,
      aiOutputId: ai.id,
      gradingData,
    },
  });
  await prisma.taskAssignment.update({
    where: { id: assignment.id },
    data: { status: "COMPLETED", regradeNote: null, regradeRequestedAt: null },
  });

  for (const item of openItems) {
    const token = settledDiscrepancyToken(finalDoc, item.fieldPath);
    await prisma.discrepancyItem.update({
      where: { id: item.id },
      data: { status: "RESOLVED", resolvedValue: token },
    });
  }

  return NextResponse.json({ ok: true });
}
