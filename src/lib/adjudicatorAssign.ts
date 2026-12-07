import { prisma } from "@/lib/prisma";
import { ADJUDICATOR_SLOT, INITIAL_GRADERS_PER_VIDEO } from "@/lib/graders";

/** Create the slot-4 assignment once three initial graders have all completed. */
export async function ensureAdjudicatorAssignment(aiOutputId: string) {
  const adjudicator = await prisma.expert.findFirst({
    where: { isFinalAdjudicator: true },
    select: { id: true },
  });
  if (!adjudicator) return null;

  const initial = await prisma.taskAssignment.findMany({
    where: { aiOutputId, graderSlot: { lt: ADJUDICATOR_SLOT } },
    select: { status: true, expertId: true },
  });
  if (initial.length < INITIAL_GRADERS_PER_VIDEO) return null;
  if (initial.some((a) => a.status !== "COMPLETED")) return null;
  if (initial.some((a) => a.expertId === adjudicator.id)) return null;

  const existing = await prisma.taskAssignment.findFirst({
    where: { aiOutputId, graderSlot: ADJUDICATOR_SLOT },
  });
  if (existing) return existing;

  return prisma.taskAssignment.create({
    data: {
      expertId: adjudicator.id,
      aiOutputId,
      kind: "EXCLUSIVE",
      status: "PENDING",
      graderSlot: ADJUDICATOR_SLOT,
    },
  });
}

/** Move unfinished final reviews to the newly designated adjudicator and backfill ready videos. */
export async function syncAdjudicatorAssignments(adjudicatorDbId: string) {
  const pending = await prisma.taskAssignment.findMany({
    where: { graderSlot: ADJUDICATOR_SLOT, status: "PENDING" },
    select: { id: true, expertId: true, aiOutputId: true },
  });
  for (const row of pending) {
    if (row.expertId === adjudicatorDbId) continue;
    const clash = await prisma.taskAssignment.findFirst({
      where: { aiOutputId: row.aiOutputId, expertId: adjudicatorDbId },
      select: { id: true },
    });
    if (clash) continue;
    await prisma.taskAssignment.update({
      where: { id: row.id },
      data: { expertId: adjudicatorDbId },
    });
  }

  const videos = await prisma.aiOutput.findMany({ select: { id: true } });
  for (const v of videos) {
    await ensureAdjudicatorAssignment(v.id);
  }
}
