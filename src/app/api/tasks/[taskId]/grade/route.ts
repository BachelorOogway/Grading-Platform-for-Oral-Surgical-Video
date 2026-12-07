import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { parseJsonSafe, stringifyJson } from "@/lib/json";
import {
  describeCategoricalPath,
  findCategoricalDisagreements,
} from "@/lib/categoricalFields";
import {
  ADJUDICATOR_SLOT,
  completedInSubmitOrder,
  GRADERS_PER_VIDEO,
  isSubmissionOrderTiebreaker,
  type GradingOrderPeer,
} from "@/lib/graders";
import { ensureAdjudicatorAssignment } from "@/lib/adjudicatorAssign";
import {
  autoOpenDisagreements,
  openDiscrepancyItems,
  syncTimingDiscrepancies,
} from "@/lib/discrepancyOpen";
import { validateLevel2PhaseTimes } from "@/lib/temporalMetrics";

export async function POST(
  req: Request,
  { params }: { params: Promise<{ taskId: string }> },
) {
  try {
    const { taskId } = await params;
    const taskAssignmentId = taskId?.trim() ?? "";
    if (!taskAssignmentId) {
      return NextResponse.json({ error: "taskId required" }, { status: 400 });
    }

    const body = await req.json();
    const expertId = (body?.expertId as string | undefined)?.trim();
    const gradingData = body?.gradingData;
    const discrepancySolvePaths: string[] = Array.isArray(
      body?.discrepancySolvePaths,
    )
      ? body.discrepancySolvePaths.map((p: unknown) => String(p).trim()).filter(Boolean)
      : [];

    if (!expertId) {
      return NextResponse.json({ error: "expertId required" }, { status: 400 });
    }
    if (!gradingData) {
      return NextResponse.json({ error: "gradingData required" }, { status: 400 });
    }

    const timeErrors = validateLevel2PhaseTimes(gradingData?.level2);
    if (timeErrors.length > 0) {
      return NextResponse.json(
        { error: `Invalid Level 2 phase times: ${timeErrors.join("; ")}` },
        { status: 400 },
      );
    }

    const assignment = await prisma.taskAssignment.findUnique({
      where: { id: taskAssignmentId },
      select: {
        id: true,
        expertId: true,
        aiOutputId: true,
        graderSlot: true,
      },
    });

    if (!assignment) {
      return NextResponse.json({ error: "task not found" }, { status: 404 });
    }
    if (assignment.graderSlot === ADJUDICATOR_SLOT) {
      return NextResponse.json(
        { error: "终评请使用终评界面提交" },
        { status: 409 },
      );
    }

    const expert = await prisma.expert.findUnique({
      where: { expertId },
      select: { id: true, expertId: true },
    });
    if (!expert || assignment.expertId !== expert.id) {
      return NextResponse.json(
        { error: "forbidden: expertId does not match this task" },
        { status: 403 },
      );
    }

    let payload: any = gradingData;

    const siblings = await prisma.taskAssignment.findMany({
      where: { aiOutputId: assignment.aiOutputId },
      include: { gradingResult: true },
    });
    const peers: GradingOrderPeer[] = siblings.map((a) => ({
      id: a.id,
      status: a.status,
      completedAt:
        a.status === "COMPLETED" && a.gradingResult
          ? a.gradingResult.submittedAt ?? a.gradingResult.updatedAt
          : null,
    }));
    const me: GradingOrderPeer = {
      id: assignment.id,
      // Treat this submit as not-yet-completed for the role check: we become
      // the third grader only when two others are already COMPLETED.
      status: "PENDING",
      completedAt: null,
    };
    const isTiebreaker = isSubmissionOrderTiebreaker(me, peers);

    // Non-tiebreakers cannot open discrepancy items via grade submit.
    const allowedDiscPaths = isTiebreaker ? discrepancySolvePaths : [];

    if (isTiebreaker) {
      const priorPeers = completedInSubmitOrder(
        peers.filter((p) => p.id !== assignment.id),
      ).slice(0, 2);
      const g1Row = siblings.find((s) => s.id === priorPeers[0]?.id);
      const g2Row = siblings.find((s) => s.id === priorPeers[1]?.id);
      const g1 = g1Row?.gradingResult
        ? parseJsonSafe(g1Row.gradingResult.gradingData, null)
        : null;
      const g2 = g2Row?.gradingResult
        ? parseJsonSafe(g2Row.gradingResult.gradingData, null)
        : null;

      // Absolute agreement: every categorical button disagreement among the
      // three forms auto-opens (incl. safety check). No silent 2:1 majority.
      const autoOpen = autoOpenDisagreements(g1, g2, gradingData);

      if (allowedDiscPaths.length > 0) {
        const disagreements = g1 && g2 ? findCategoricalDisagreements(g1, g2) : [];
        const labelByPath = new Map(disagreements.map((d) => [d.path, d.label]));
        await openDiscrepancyItems(
          assignment.aiOutputId,
          allowedDiscPaths.map((path) => ({
            path,
            label:
              labelByPath.get(path) ?? describeCategoricalPath(path),
          })),
          expert.expertId,
          { resetVotes: true },
        );
      }

      await openDiscrepancyItems(
        assignment.aiOutputId,
        autoOpen,
        expert.expertId,
      );

      payload = structuredClone(gradingData);
      payload.consensusMeta = {
        role: "tiebreaker",
        graderSlot: assignment.graderSlot,
        disagreementCount: autoOpen.length,
        discrepancySolvePaths: allowedDiscPaths,
        // Absolute agreement: leave the submitter's answers as-is; contested
        // fields are resolved via discrepancy items, not majority overwrite.
      };
    } else {
      payload = {
        ...gradingData,
        consensusMeta: {
          role: "primary",
          graderSlot: assignment.graderSlot,
        },
      };
    }

    const gradingDataStr = stringifyJson(payload);

    await prisma.gradingResult.upsert({
      where: { taskAssignmentId },
      update: { gradingData: gradingDataStr },
      create: {
        taskAssignmentId,
        expertId: assignment.expertId,
        aiOutputId: assignment.aiOutputId,
        gradingData: gradingDataStr,
      },
    });

    await prisma.taskAssignment.update({
      where: { id: taskAssignmentId },
      data: {
        status: "COMPLETED",
        regradeNote: null,
        regradeRequestedAt: null,
      },
    });

    // Initial graders only. Their saved answers stay as submitted so ground
    // truth keeps every expert's own record. The adjudicator's seed concatenates
    // text later and does not write back onto these rows.
    const after = await prisma.taskAssignment.findMany({
      where: {
        aiOutputId: assignment.aiOutputId,
        status: "COMPLETED",
        graderSlot: { lt: ADJUDICATOR_SLOT },
      },
      include: { gradingResult: true },
      orderBy: { graderSlot: "asc" },
    });

    // Absolute agreement among the initial graders: any pairwise categorical
    // disagreement opens a discrepancy for the final adjudicator.
    if (after.length >= 2) {
      const completedGs = after.flatMap((a) => {
        if (!a.gradingResult) return [];
        const g = parseJsonSafe(a.gradingResult.gradingData, null);
        return g && typeof g === "object" ? [g] : [];
      });
      await openDiscrepancyItems(
        assignment.aiOutputId,
        autoOpenDisagreements(...completedGs),
        expert.expertId,
      );
    }

    if (after.length >= GRADERS_PER_VIDEO) {
      await ensureAdjudicatorAssignment(assignment.aiOutputId);
    }

    // Level 2 timing: >3s apart on a bound or on the window length
    const timingPaths = await syncTimingDiscrepancies(
      assignment.aiOutputId,
      expert.expertId,
    );

    return NextResponse.json({
      ok: true,
      graderSlot: assignment.graderSlot,
      timingDiscrepancies: timingPaths,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error("[grade POST]", message);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
