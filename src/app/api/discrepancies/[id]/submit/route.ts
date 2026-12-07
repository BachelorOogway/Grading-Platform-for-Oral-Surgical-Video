import { NextResponse } from "next/server";

/** Initial graders no longer submit discrepancy rounds. The designated adjudicator submits /api/adjudicate. */
export async function POST() {
  return NextResponse.json(
    {
      error:
        "分歧由管理员指定的终评者在终评界面裁定，初评者不再提交 discrepancy。",
    },
    { status: 403 },
  );
}
