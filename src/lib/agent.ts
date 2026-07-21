// Day Planner Agent -- core logic (TypeScript port of agent.py).
//
// Rung 2 (TypeScript): The Loop.
// Two upgrades from Rung 1:
// 1. The tool-calling logic is now a real loop -- it keeps running as
//    long as Claude keeps asking for tools, instead of assuming exactly
//    one round-trip.
// 2. The user's mood/energy/social/budget/time window are now real
//    inputs (buildPrompt), combined with today's actual date.

import Anthropic from "@anthropic-ai/sdk";

const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });

// Hardcoded for now -- San Jose, CA (95117), same default as the Python
// version. Becomes dynamic again once we port set_location (Rung 5
// equivalent).
export const LOCATION = {
  label: "San Jose, CA 95117",
  latitude: 37.3108,
  longitude: -121.9623,
};

// Open-Meteo reports weather as a numeric "WMO weather code" instead of
// a word. Translates the codes we're likely to see into plain English.
const WEATHER_CODES: Record<number, string> = {
  0: "clear sky",
  1: "mainly clear",
  2: "partly cloudy",
  3: "overcast",
  45: "fog",
  48: "depositing rime fog",
  51: "light drizzle",
  53: "moderate drizzle",
  55: "dense drizzle",
  61: "slight rain",
  63: "moderate rain",
  65: "heavy rain",
  71: "slight snow",
  73: "moderate snow",
  75: "heavy snow",
  80: "slight rain showers",
  81: "moderate rain showers",
  82: "violent rain showers",
  95: "thunderstorm",
};

async function getWeather(): Promise<string> {
  const url = new URL("https://api.open-meteo.com/v1/forecast");
  url.searchParams.set("latitude", String(LOCATION.latitude));
  url.searchParams.set("longitude", String(LOCATION.longitude));
  url.searchParams.set("current", "temperature_2m,weather_code");
  url.searchParams.set("temperature_unit", "fahrenheit");

  const response = await fetch(url);
  const data = await response.json();
  const condition = WEATHER_CODES[data.current.weather_code] ?? "unknown conditions";
  return `${LOCATION.label}: ${data.current.temperature_2m}°F, ${condition}.`;
}

// This is how we *describe* the tool to Claude -- name, plain-English
// description (Claude uses this to decide WHEN to call it), and an
// input_schema. Our tool needs no inputs since the location is
// hardcoded, so the schema just says "no properties required."
const weatherTool: Anthropic.Tool = {
  name: "get_weather",
  description:
    `Get the current weather for the user's default location (${LOCATION.label}). ` +
    "Use this whenever the user asks about weather, whether to go outside, " +
    "or anything that depends on current conditions.",
  input_schema: {
    type: "object",
    properties: {},
  },
};

// TOOLS lists every tool Claude is allowed to call. TOOL_FUNCTIONS maps
// each tool's name to the real function that runs it -- each one takes
// the tool's raw `input` object (whatever Claude decided to pass) and
// returns a string. Right now there's only one of each; this is the
// shape we'll keep adding to in Rung 3 (events, places) without
// changing the loop logic below.
const TOOLS: Anthropic.Tool[] = [weatherTool];
const TOOL_FUNCTIONS: Record<string, (input: Record<string, unknown>) => Promise<string>> = {
  get_weather: getWeather,
};

export function buildPrompt(
  mood: string,
  energy: string,
  social: string,
  budget: string,
  timeWindow: string
): string {
  const today = new Date().toLocaleDateString("en-US", {
    weekday: "long",
    year: "numeric",
    month: "long",
    day: "numeric",
  }); // e.g. "Monday, July 20, 2026"
  return (
    `Today is ${today}. Help me plan my day.\n` +
    `Mood: ${mood}\n` +
    `Energy level: ${energy}\n` +
    `Solo or social: ${social}\n` +
    `Budget: ${budget}\n` +
    `Available time window: ${timeWindow}\n`
  );
}

export async function askAgent(userMessage: string): Promise<string> {
  const messages: Anthropic.MessageParam[] = [{ role: "user", content: userMessage }];

  // The agent loop: keep going as long as Claude keeps asking for tools.
  while (true) {
    const response = await client.messages.create({
      model: "claude-haiku-4-5-20251001",
      max_tokens: 800,
      tools: TOOLS,
      messages,
    });

    // stop_reason tells us WHY Claude stopped generating. Anything
    // other than "tool_use" means Claude is done -- exit the loop and
    // return its answer.
    if (response.stop_reason !== "tool_use") {
      const block = response.content[0];
      return block.type === "text" ? block.text : "";
    }

    // Claude wants at least one tool run. Record its request in the
    // conversation history first.
    messages.push({ role: "assistant", content: response.content });

    // A single response can ask for more than one tool call (e.g.
    // weather AND events in the same turn), so we handle all of them
    // before looping back to Claude.
    const toolResults: Anthropic.ToolResultBlockParam[] = [];
    for (const block of response.content) {
      if (block.type === "tool_use") {
        const toolFunction = TOOL_FUNCTIONS[block.name];
        const result = await toolFunction(block.input as Record<string, unknown>);
        toolResults.push({
          type: "tool_result",
          tool_use_id: block.id,
          content: result,
        });
      }
    }
    messages.push({ role: "user", content: toolResults });

    // Loop back: Claude sees the tool result(s) and decides again --
    // ask for another tool, or finish. We don't know in advance how
    // many times this will happen, which is why it's a `while (true)`
    // instead of a fixed number of steps.
  }
}
