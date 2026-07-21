// The real /api/plan endpoint -- the frontend form POSTs mood/energy/
// social/budget/timeWindow here as JSON, we build the prompt and run
// the agent loop, and return the finished plan as text.

import { NextResponse } from "next/server";
import { askAgent, buildPrompt } from "@/lib/agent";

export async function POST(request: Request) {
  const { mood, energy, social, budget, timeWindow } = await request.json();

  const prompt = buildPrompt(mood, energy, social, budget, timeWindow);
  const answer = await askAgent(prompt);

  return NextResponse.json({ answer });
}
