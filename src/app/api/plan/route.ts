// The real /api/plan endpoint -- the frontend form POSTs location/mood/
// energy/social/budget/timeWindow here as JSON, we build the prompt and
// run the agent loop, and return the finished plan as text.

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
  const answer = await askAgent(prompt, resolvedLocation);

  return NextResponse.json({ answer, location: resolvedLocation.label });
}
