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

async function searchEvents(input: { query: string }): Promise<string> {
  const response = await fetch("https://api.tavily.com/search", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      api_key: process.env.TAVILY_API_KEY,
      query: input.query,
      max_results: 5,
    }),
  });
  const data = await response.json();
  const results: { title: string; content: string; url: string }[] = data.results ?? [];
  if (results.length === 0) return "No events found for that search.";

  return results
    .map((r) => `- ${r.title}: ${r.content.slice(0, 200).replace(/\n/g, " ")}... (${r.url})`)
    .join("\n");
}

// Unlike get_weather, this tool takes a real input: "query". Claude
// writes the actual search string itself based on the user's mood/
// social/budget -- we don't hardcode what it searches for.
const eventsTool: Anthropic.Tool = {
  name: "search_events",
  description:
    "Search the web for free or low-cost local community events -- " +
    "markets, festivals, meetups, pop-ups, city-organized happenings. " +
    "Prefer this over ticketed concerts/shows. Use when the user " +
    "wants something social or is curious what's happening locally. " +
    "Write a specific search query including the location and a time " +
    "frame (e.g. 'this weekend').",
  input_schema: {
    type: "object",
    properties: {
      query: {
        type: "string",
        description: "The search query to run, e.g. 'free community events San Jose CA this weekend'",
      },
    },
    required: ["query"],
  },
};

async function findPlaces(input: { query: string }): Promise<string> {
  const response = await fetch("https://places.googleapis.com/v1/places:searchText", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Goog-Api-Key": process.env.GOOGLE_PLACES_API_KEY ?? "",
      // The new Places API requires you to explicitly list which
      // fields you want back -- it doesn't return everything by
      // default the way the legacy API did.
      "X-Goog-FieldMask": "places.displayName,places.formattedAddress,places.rating",
    },
    body: JSON.stringify({
      textQuery: input.query,
      locationBias: {
        circle: {
          center: { latitude: LOCATION.latitude, longitude: LOCATION.longitude },
          radius: 8000.0, // ~5 miles
        },
      },
      pageSize: 5,
    }),
  });
  const data = await response.json();

  // If the API key doesn't match this API version, Google returns an
  // "error" object instead of "places". We surface that message
  // instead of crashing, so it's obvious what to fix.
  if (data.error) {
    return `Places search failed: ${data.error.message ?? "unknown error"}`;
  }

  const places: { displayName?: { text: string }; formattedAddress?: string; rating?: number }[] =
    data.places ?? [];
  if (places.length === 0) return "No places found for that search.";

  return places
    .map((p) => {
      const name = p.displayName?.text ?? "Unknown";
      const address = p.formattedAddress ?? "address unavailable";
      const rating = p.rating ?? "no rating";
      return `- ${name} (${rating}⭐): ${address}`;
    })
    .join("\n");
}

const placesTool: Anthropic.Tool = {
  name: "find_places",
  description:
    "Search for real cafes, parks, shops, or other points of interest " +
    `near ${LOCATION.label} using Google Places. Use this when the ` +
    "user wants a concrete place to go -- e.g. a quiet cafe for a " +
    "low-energy morning, a park for a walk, a bookstore to browse. " +
    "Write a specific, natural-language query.",
  input_schema: {
    type: "object",
    properties: {
      query: {
        type: "string",
        description: "What kind of place to search for, e.g. 'quiet coffee shop' or 'walkable park'",
      },
    },
    required: ["query"],
  },
};

// TOOLS lists every tool Claude is allowed to call. TOOL_FUNCTIONS maps
// each tool's name to the real function that runs it -- each one takes
// the tool's raw `input` object (whatever Claude decided to pass) and
// returns a string.
const TOOLS: Anthropic.Tool[] = [weatherTool, eventsTool, placesTool];
// Each tool function has its own input shape (Claude's tool_use.input
// is untyped at compile time, same as Python's **block.input), so this
// map needs a permissive common type.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const TOOL_FUNCTIONS: Record<string, (input: any) => Promise<string>> = {
  get_weather: getWeather,
  search_events: searchEvents,
  find_places: findPlaces,
};

// The system prompt is separate from the user's message -- it's sent
// on every request and shapes HOW Claude answers, not WHAT it answers.
// This is where we lock in the actual output shape from the project
// brief: reasoning + 2-3 concrete stops + one backup, instead of
// whatever loose format Claude might otherwise pick.
const SYSTEM_PROMPT = `You are a personal day-planning agent for a user in \
${LOCATION.label}. You have tools for real-time weather, local events, \
and places -- use them whenever the user's mood, energy, social \
preference, or budget would benefit from real data (e.g. don't suggest \
an outdoor picnic without checking the weather first).

The user will tell you what time window they actually have free (e.g. \
"6pm-10pm tonight" or "all day"). Only suggest stops that realistically \
fit inside that window, accounting for how long each stop takes and \
rough travel time between them -- if the window is short (a few hours), \
suggest fewer stops (even just 1-2) rather than cramming in 3.

Always structure your final answer as:
1. A short (1-2 sentence) explanation of the plan's reasoning, tied to \
today's actual weather, the user's stated mood/energy/budget, AND their \
available time window.
2. 2-3 concrete stops (fewer if the time window is short), each with a \
rough time (e.g. "6:00pm") reflecting the user's actual window. Each \
stop must be a specific named place or event returned by your tools \
(e.g. "A.M. Craft coffee" or "Farmers Market at St. James Park"), never \
a generic category like "a local cafe" or a bare link.
3. One labeled backup option, for if a stop is closed or weather changes.

Keep the tone warm and casual, like a friend who knows the area -- not \
a corporate itinerary. Never mention your tools by name (e.g. "find_places") \
in your answer -- write as if you already know the area.`;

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
      system: SYSTEM_PROMPT,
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
        const result = await toolFunction(block.input);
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
