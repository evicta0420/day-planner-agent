// The real /api/plan endpoint -- the frontend form POSTs location/mood/
// energy/social/budget/timeWindow here as JSON, we build the prompt and
// run the agent loop, and return the finished plan as structured data
// (see the DayPlan type in lib/agent.ts) rather than a text blob.

import { NextResponse } from "next/server";
import { askAgent, buildPrompt, DEFAULT_LOCATION, geocodeLocation } from "@/lib/agent";

export async function POST(request: Request) {
  const { location, mood, energy, social, budget, timeWindow } = await request.json();

  // Each request resolves its own location -- no shared state between
  // requests, so two people (or two tabs) planning different cities at
  // the same time never interfere with each other.
  let resolvedLocation = DEFAULT_LOCATION;
  if (location && location.trim() && location !== DEFAULT_LOCATION.label) {
    try {
      resolvedLocation = await geocodeLocation(location);
    } catch {
      // Couldn't find a match -- silently fall back to the default
      // rather than failing the whole request over a typo'd city name.
    }
  }

  const prompt = buildPrompt(resolvedLocation, mood, energy, social, budget, timeWindow);

  // askAgent calls an external API that can genuinely fail for reasons
  // outside our control -- billing/rate limits, network issues. Without
  // this, an error here would surface as an unhandled 500 with no body,
  // and the frontend would have nothing sensible to show the user.
  try {
    const plan = await askAgent(prompt, resolvedLocation);
    return NextResponse.json({ plan, location: resolvedLocation.label });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Something went wrong.";
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
