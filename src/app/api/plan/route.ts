// Temporary test route for Rung 1 -- hardcoded question, same as the
// Python Rung 1 test ("Should I go outside today?"). This will grow
// into the real /api/plan endpoint the frontend form calls, once we
// get to Rung 2 (real inputs) and beyond.

import { NextResponse } from "next/server";
import { askAgent } from "@/lib/agent";

export async function GET() {
  const answer = await askAgent("Should I go outside today?");
  return NextResponse.json({ answer });
}
