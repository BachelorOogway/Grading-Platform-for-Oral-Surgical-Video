import { NextResponse } from "next/server";
import {
  AssignmentKind,
  getAssignmentConfig,
  isInRanges,
  syncSharedAssignmentsForExpert,
} from "@/lib/assignmentConfig";
import { ADJUDICATOR_SLOT, INITIAL_GRADERS_PER_VIDEO } from "@/lib/graders";
import { prisma } from "@/lib/prisma";
import { parseVideoNumber } from "@/lib/videoId";

export async function GET(req: Request) {
  const url = new URL(req.url);
  const expertId = url.searchParams.get("expertId")?.trim();
  if (!expertId) {
    return NextResponse.json({ error: "expertId required" }, { status: 400 });
  }

  const expert = await prisma.expert.findUnique({
    where: { expertId },
    select: { id: true, expertId: true, isFinalAdjudicator: true },
  });
  if (!expert) {
    return NextResponse.json({ error: "expert not found" }, { status: 404 });
  }

  await syncSharedAssignmentsForExpert(expert.id);

  const config = await getAssignmentConfig();

  const assignments = await prisma.taskAssignment.findMany({
    where: { expertId: expert.id },
    include: {
      aiOutput: true,
      gradingResult: { select: { submittedAt: true, updatedAt: true } },
    },
    orderBy: { updatedAt: "desc" },
  });

  // Sibling completion times per video — needed for this-round Grader N/3.
  const aiIds = [...new Set(assignments.map((a) => a.aiOutputId))];
  const siblingRows =
    aiIds.length === 0
      ? []
      : await prisma.taskAssignment.findMany({
          where: { aiOutputId: { in: aiIds } },
          include: {
            gradingResult: { select: { submittedAt: true, updatedAt: true } },
          },
        });
  const siblingsByAi = new Map<string, typeof siblingRows>();
  for (const row of siblingRows) {
    const list = siblingsByAi.get(row.aiOutputId) ?? [];
    list.push(row);
    siblingsByAi.set(row.aiOutputId, list);
  }

  const { gradingRoundSlot } = await import("@/lib/graders");

  const mapItem = (a: (typeof assignments)[number]) => {
    const sibs = (siblingsByAi.get(a.aiOutputId) ?? []).map((s) => ({
      id: s.id,
      status: s.status,
      completedAt:
        s.status === "COMPLETED" && s.gradingResult
          ? s.gradingResult.submittedAt ?? s.gradingResult.updatedAt
          : null,
    }));
    return {
      taskAssignmentId: a.id,
      aiOutputId: a.aiOutputId,
      videoOutputId: a.aiOutput.videoOutputId,
      status: a.status,
      kind: a.kind,
      graderSlot: a.graderSlot,
      graderRoundSlot: gradingRoundSlot(a.id, sibs),
      updatedAt: a.updatedAt,
      regradeNote: a.regradeNote,
      regradeRequestedAt: a.regradeRequestedAt,
    };
  };

  const pending = assignments.filter((a) => a.status === "PENDING").map(mapItem);
  const completed = assignments
    .filter((a) => a.status === "COMPLETED")
    .map(mapItem);

  const allOutputs = await prisma.aiOutput.findMany({
    select: { id: true, videoOutputId: true },
  });

  const initialAssignments = await prisma.taskAssignment.findMany({
    where: { graderSlot: { lt: ADJUDICATOR_SLOT } },
    select: { aiOutputId: true },
  });
  const countByAi = new Map<string, number>();
  for (const row of initialAssignments) {
    countByAi.set(row.aiOutputId, (countByAi.get(row.aiOutputId) ?? 0) + 1);
  }

  const myAiIds = new Set(assignments.map((a) => a.aiOutputId));

  // Claimable: configured-range videos with < 3 graders and not already mine
  const claimable = allOutputs
    .filter((o) => {
      const n = parseVideoNumber(o.videoOutputId);
      if (n === null) return false;
      if (!isInRanges(n, config.exclusiveRanges)) return false;
      if (myAiIds.has(o.id)) return false;
      if (expert.isFinalAdjudicator) return false;
      return (countByAi.get(o.id) ?? 0) < INITIAL_GRADERS_PER_VIDEO;
    })
    .map((o) => ({
      videoOutputId: o.videoOutputId,
      videoNumber: parseVideoNumber(o.videoOutputId),
      slotsTaken: countByAi.get(o.id) ?? 0,
      slotsTotal: INITIAL_GRADERS_PER_VIDEO,
    }))
    .sort((a, b) => (a.videoNumber ?? 0) - (b.videoNumber ?? 0));

  const openDiscrepancies = await prisma.discrepancyItem.findMany({
    where: {
      status: "OPEN",
      aiOutput: {
        assignments: { some: { expertId: expert.id } },
      },
    },
    include: {
      votes: true,
      aiOutput: {
        select: {
          videoOutputId: true,
          assignments: {
            select: { id: true, status: true, expertId: true },
          },
        },
      },
    },
    orderBy: { createdAt: "asc" },
  });

  // Omit items this expert already answered in the current round — they leave
  // the dashboard until votes are cleared (full round still disagreed).
  // Also hide the whole video while any grader is PENDING (e.g. admin regrade):
  // discrepancy solve resumes only after everyone has completed again.
  const discrepancies = openDiscrepancies
    .map((d) => {
      const myAssignment = d.aiOutput.assignments.find(
        (a) => a.expertId === expert.id,
      );
      const anyPending = d.aiOutput.assignments.some(
        (a) => a.status === "PENDING",
      );
      const myVote = d.votes.find((v) => v.expertId === expert.expertId);
      return {
        id: d.id,
        videoOutputId: d.aiOutput.videoOutputId,
        fieldPath: d.fieldPath,
        fieldLabel: d.fieldLabel,
        status: d.status,
        taskAssignmentId: myAssignment?.id ?? null,
        submittedCount: d.votes.length,
        total: INITIAL_GRADERS_PER_VIDEO,
        mySubmitted: Boolean(myVote),
        myChoice: myVote?.choice ?? null,
        videoHasPendingGrader: anyPending,
      };
    })
    .filter((d) => !d.mySubmitted && !d.videoHasPendingGrader);

  const finalReviews = expert.isFinalAdjudicator
    ? (
        await prisma.taskAssignment.findMany({
          where: {
            expertId: expert.id,
            graderSlot: ADJUDICATOR_SLOT,
            status: "PENDING",
          },
          include: {
            aiOutput: {
              select: {
                videoOutputId: true,
                assignments: {
                  where: { graderSlot: { lt: ADJUDICATOR_SLOT } },
                  select: { status: true },
                },
                discrepancies: {
                  where: { status: "OPEN" },
                  select: { id: true },
                },
              },
            },
          },
          orderBy: { assignedAt: "asc" },
        })
      )
        .filter((a) => {
          const initials = a.aiOutput.assignments;
          return (
            initials.length >= INITIAL_GRADERS_PER_VIDEO &&
            initials.every((s) => s.status === "COMPLETED")
          );
        })
        .map((a) => ({
          taskAssignmentId: a.id,
          aiOutputId: a.aiOutputId,
          videoOutputId: a.aiOutput.videoOutputId,
          openCount: a.aiOutput.discrepancies.length,
        }))
    : [];

  return NextResponse.json({
    config,
    isFinalAdjudicator: expert.isFinalAdjudicator,
    gradersPerVideo: INITIAL_GRADERS_PER_VIDEO,
    pending,
    completed,
    claimable,
    discrepancies: [],
    finalReviews,
    sharedPending: pending.filter((p) => p.kind === AssignmentKind.SHARED),
    exclusivePending: pending.filter((p) => p.kind === AssignmentKind.EXCLUSIVE),
  });
}
