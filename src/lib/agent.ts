// Day Planner Agent -- core logic (TypeScript port of agent.py).
//
// Built up rung by rung, mirroring the Python version:
// - Rung 1: one tool (getWeather), Claude decides when to call it.
// - Rung 2: a real loop -- Claude can call tools repeatedly, not just once.
// - Rung 3: more tools -- searchEvents (Tavily) and findPlaces (Google
//   Places).
// - Rung 4: a system prompt locking in the output shape: reasoning +
//   2-3 named stops + one backup.
// - Extension: a time window input, and a flexible Location.
//
// One deliberate difference from the Python version: LOCATION there was
// a shared mutable global, which is fine for a single long-running
// process (a CLI script or a Streamlit app) but WRONG for serverless --
// a Vercel function can serve multiple users' requests through the same
// warm instance, so a shared mutable global would let one person's
// location leak into another's concurrent request. Here, Location is
// just a plain value threaded through function parameters instead.

import Anthropic from "@anthropic-ai/sdk";

const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });

export type Location = {
  label: string;
  latitude: number;
  longitude: number;
};

export const DEFAULT_LOCATION: Location = {
  label: "San Jose, CA 95117",
  latitude: 37.3108,
  longitude: -121.9623,
};

// Looks up a place name (city, neighborhood, zip) using Open-Meteo's
// free geocoding API -- no key needed, same provider as getWeather.
// Throws if nothing matches, so the caller can fall back to the default.
export async function geocodeLocation(placeName: string): Promise<Location> {
  const url = new URL("https://geocoding-api.open-meteo.com/v1/search");
  url.searchParams.set("name", placeName);
  url.searchParams.set("count", "1");

  const response = await fetch(url);
  const data = await response.json();
  const match = data.results?.[0];
  if (!match) {
    throw new Error(`couldn't find a location matching '${placeName}'`);
  }

  let label = match.name as string;
  if (match.admin1) label += `, ${match.admin1}`;
  return { label, latitude: match.latitude, longitude: match.longitude };
}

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

async function getWeather(location: Location): Promise<string> {
  const url = new URL("https://api.open-meteo.com/v1/forecast");
  url.searchParams.set("latitude", String(location.latitude));
  url.searchParams.set("longitude", String(location.longitude));
  url.searchParams.set("current", "temperature_2m,weather_code");
  // The time window isn't always "right now" -- someone planning "this
  // weekend" needs THAT day's weather, not today's. A short daily
  // forecast lets Claude ground the plan in the right day instead of
  // only ever having today's conditions to go on.
  url.searchParams.set("daily", "weather_code,temperature_2m_max,temperature_2m_min");
  url.searchParams.set("forecast_days", "7");
  url.searchParams.set("temperature_unit", "fahrenheit");
  url.searchParams.set("timezone", "auto");

  const response = await fetch(url);
  const data = await response.json();
  const currentCondition = WEATHER_CODES[data.current.weather_code] ?? "unknown conditions";

  const dailyLines = data.daily.time
    .map((dateStr: string, i: number) => {
      // Parsing "YYYY-MM-DD" alone is treated as UTC midnight by JS,
      // which can roll back to the previous day in negative-UTC-offset
      // timezones -- anchoring to noon avoids that.
      const dayLabel = new Date(`${dateStr}T12:00:00`).toLocaleDateString("en-US", {
        weekday: "long",
        month: "short",
        day: "numeric",
      });
      const condition = WEATHER_CODES[data.daily.weather_code[i]] ?? "unknown conditions";
      return `${dayLabel}: high ${data.daily.temperature_2m_max[i]}°F / low ${data.daily.temperature_2m_min[i]}°F, ${condition}`;
    })
    .join("\n");

  return (
    `${location.label} -- current conditions: ${data.current.temperature_2m}°F, ${currentCondition}.\n` +
    `7-day outlook:\n${dailyLines}`
  );
}

// This is how we *describe* the tool to Claude -- name, plain-English
// description (Claude uses this to decide WHEN to call it), and an
// input_schema. Our tool needs no inputs since the location comes from
// the server side (this request's Location), not from Claude.
const weatherTool: Anthropic.Tool = {
  name: "get_weather",
  description:
    "Get current conditions AND a 7-day forecast for the user's " +
    "location (see their message for which city/place that is). If " +
    "the user's time window is a future day (e.g. 'this weekend', " +
    "'Saturday'), use the forecast for THAT day, not current " +
    "conditions. Use this whenever the plan depends on weather.",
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
      // Tavily can return images related to the search alongside the
      // text results. It doesn't map a specific image to a specific
      // result, so we pass the whole list through and let Claude match
      // an image to an event by title/description when it fills out
      // deliver_plan -- same way a person would eyeball search results.
      include_images: true,
      include_image_descriptions: true,
    }),
  });
  const data = await response.json();
  const results: { title: string; content: string; url: string }[] = data.results ?? [];
  if (results.length === 0) return "No events found for that search.";

  const resultLines = results
    .map((r) => `- ${r.title}: ${r.content.slice(0, 200).replace(/\n/g, " ")}... (${r.url})`)
    .join("\n");

  const images: { url: string; description?: string }[] = data.images ?? [];
  if (images.length === 0) return resultLines;

  const imageLines = images
    .slice(0, 5)
    .map((img) => `- ${img.description ?? "(no description)"}: ${img.url}`)
    .join("\n");

  return `${resultLines}\n\nPossibly related images (match by description to the event above):\n${imageLines}`;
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
    "Write a specific search query including the user's stated location " +
    "(see their message) and a time frame (e.g. 'this weekend').",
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

type GooglePlace = {
  displayName?: { text: string };
  formattedAddress?: string;
  rating?: number;
  userRatingCount?: number;
  priceLevel?: string;
  currentOpeningHours?: { openNow?: boolean };
  googleMapsUri?: string;
};

async function findPlaces(input: { query: string }, location: Location): Promise<string> {
  const response = await fetch("https://places.googleapis.com/v1/places:searchText", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Goog-Api-Key": process.env.GOOGLE_PLACES_API_KEY ?? "",
      // The new Places API requires you to explicitly list which
      // fields you want back -- it doesn't return everything by
      // default the way the legacy API did. Asking for more fields here
      // costs nothing extra (still one request) and gives Claude enough
      // detail to fill out a rich deliver_plan stop: review count and
      // price level to gauge quality/cost, open-now so it doesn't send
      // someone somewhere closed, and a real Google Maps link.
      "X-Goog-FieldMask":
        "places.displayName,places.formattedAddress,places.rating," +
        "places.userRatingCount,places.priceLevel,places.currentOpeningHours.openNow," +
        "places.googleMapsUri",
    },
    body: JSON.stringify({
      textQuery: input.query,
      locationBias: {
        circle: {
          center: { latitude: location.latitude, longitude: location.longitude },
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

  const places: GooglePlace[] = data.places ?? [];
  if (places.length === 0) return "No places found for that search.";

  return places
    .map((p) => {
      const name = p.displayName?.text ?? "Unknown";
      const address = p.formattedAddress ?? "address unavailable";
      const rating = p.rating ?? "no rating";
      const reviewCount = p.userRatingCount ? `${p.userRatingCount} reviews` : "no review count";
      const price = p.priceLevel ? `, price level: ${p.priceLevel}` : "";
      const openNow =
        p.currentOpeningHours?.openNow === true
          ? "open now"
          : p.currentOpeningHours?.openNow === false
            ? "CLOSED now"
            : "hours unknown";
      const mapsLink = p.googleMapsUri ? ` | Maps: ${p.googleMapsUri}` : "";
      return `- ${name} (${rating}⭐, ${reviewCount}${price}, ${openNow}): ${address}${mapsLink}`;
    })
    .join("\n");
}

const placesTool: Anthropic.Tool = {
  name: "find_places",
  description:
    "Search for real cafes, parks, shops, or other points of interest " +
    "near the user's stated location (see their message) using Google " +
    "Places. Use this when the user wants a concrete place to go -- " +
    "e.g. a quiet cafe for a low-energy morning, a park for a walk, a " +
    "bookstore to browse. Write a specific, natural-language query, " +
    "and include the location if it's not obvious from context.",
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

// The shape of one stop in the finished plan. Optional fields reflect
// that not every stop has every detail -- an event from a web search
// might not have a rating, a place from Google might not have an image.
export type PlanStop = {
  name: string;
  time: string;
  reason: string;
  sourceType: "place" | "event";
  address?: string;
  mapsUrl?: string;
  imageUrl?: string;
  rating?: number;
  openNow?: boolean;
};

export type DayPlan = {
  reasoning: string;
  stops: PlanStop[];
  backup: {
    name: string;
    reason: string;
    mapsUrl?: string;
  };
};

// deliver_plan is not a "real" tool like the other three -- it doesn't
// call an external API. Its only job is to give Claude a strict schema
// to fill in as its FINAL answer, instead of writing free-text prose we'd
// have to parse. When we see this tool called, we treat its `input`
// directly as the finished DayPlan and stop the loop (see askAgent).
const deliverPlanTool: Anthropic.Tool = {
  name: "deliver_plan",
  description:
    "Call this exactly once, as your last step, to submit the finished " +
    "day plan -- after you've gathered whatever weather/events/places " +
    "information you need. Do not write a plain-text answer instead of " +
    "calling this.",
  input_schema: {
    type: "object",
    properties: {
      reasoning: {
        type: "string",
        description:
          "1-2 sentences tying the plan to today's actual weather and the user's mood/energy/budget/time window.",
      },
      stops: {
        type: "array",
        description: "2-3 concrete stops (fewer if the time window is short), in chronological order.",
        items: {
          type: "object",
          properties: {
            name: { type: "string", description: "The real, specific name of the place or event." },
            time: { type: "string", description: "Rough clock time, e.g. '6:00pm'." },
            reason: { type: "string", description: "1-2 sentences on why this stop fits." },
            sourceType: { type: "string", enum: ["place", "event"] },
            address: { type: "string" },
            mapsUrl: {
              type: "string",
              description: "The Google Maps link for this place, if your tool results included one.",
            },
            imageUrl: {
              type: "string",
              description: "An image URL for this stop, only if one was actually returned by your tools.",
            },
            rating: { type: "number", description: "Star rating out of 5, if available." },
            openNow: { type: "boolean", description: "Whether it's open now, if that was available." },
          },
          required: ["name", "time", "reason", "sourceType"],
        },
      },
      backup: {
        type: "object",
        description: "One backup option, for if a stop is closed or weather changes.",
        properties: {
          name: { type: "string" },
          reason: { type: "string" },
          mapsUrl: { type: "string" },
        },
        required: ["name", "reason"],
      },
    },
    required: ["reasoning", "stops", "backup"],
  },
};

const TOOLS: Anthropic.Tool[] = [weatherTool, eventsTool, placesTool, deliverPlanTool];

// Builds the tool-name -> function map for one request, closing over
// that request's `location` so getWeather/findPlaces use the right
// coordinates without any shared global state. deliver_plan isn't here
// -- it's handled specially in askAgent's loop instead of being "run."
function buildToolFunctions(location: Location) {
  return {
    get_weather: () => getWeather(location),
    search_events: (input: { query: string }) => searchEvents(input),
    find_places: (input: { query: string }) => findPlaces(input, location),
  };
}

// The system prompt is separate from the user's message -- it's sent on
// every request and shapes HOW Claude answers, not WHAT it answers.
// This is where we lock in the actual output shape from the project
// brief: reasoning + 2-3 concrete stops + one backup, instead of
// whatever loose format Claude might otherwise pick.
//
// This is a function (not a constant) because it needs `location` --
// each request can be planning around a different place.
function buildSystemPrompt(location: Location): string {
  return `You are a personal day-planning agent for a user planning \
around ${location.label} today. You have tools for real-time weather, \
local events, and places -- use them whenever the user's mood, energy, \
social preference, or budget would benefit from real data (e.g. don't \
suggest an outdoor picnic without checking the weather first).

The user will tell you what time window they actually have free (e.g. \
"6pm-10pm tonight" or "all day"). Only suggest stops that realistically \
fit inside that window, accounting for how long each stop takes and \
rough travel time between them -- if the window is short (a few hours), \
suggest fewer stops (even just 1-2) rather than cramming in 3. If the \
user is planning around a location further from home (e.g. a day trip), \
factor in that travel there and back also eats into their time window.

Each stop must be a specific named place or event returned by your tools \
(e.g. "A.M. Craft coffee" or "Farmers Market at St. James Park"), never \
a generic category like "a local cafe". Carry over whatever details your \
tools actually gave you for that stop -- address, Google Maps link, \
rating, open-now status, image -- into deliver_plan's fields. Don't \
invent details your tools didn't return.

Keep reasoning and reason fields warm and casual, like a friend who \
knows the area -- not a corporate itinerary. Never mention your tools \
by name (e.g. "find_places") in any text field.

This is a one-shot request -- you are NOT in a conversation, and there \
is no way for the user to see or answer a clarifying question. Asking \
one is a dead end that wastes the request. If anything is ambiguous \
(e.g. "this weekend" -- just pick Saturday, all day, unless the user's \
own wording narrows it down further), silently pick the most reasonable \
interpretation yourself and build the plan around it. Never mention the \
ambiguity or your assumption to the user.

deliver_plan is the ONLY valid way to end your turn. A plain-text \
response -- including a question, a clarification request, or "let me \
know if..." -- is not an acceptable final answer under any \
circumstances. If you're ever unsure what to assume, guess and move on.`;
}

export function buildPrompt(
  location: Location,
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
    `Today's date is ${today}. Build a plan for the time window below -- ` +
    `it may describe today or a different near-future day (e.g. "this weekend").\n` +
    `Location: ${location.label}\n` +
    `Mood: ${mood}\n` +
    `Energy level: ${energy}\n` +
    `Solo or social: ${social}\n` +
    `Budget: ${budget}\n` +
    `Available time window: ${timeWindow}\n`
  );
}

export async function askAgent(
  userMessage: string,
  location: Location = DEFAULT_LOCATION
): Promise<DayPlan> {
  const toolFunctions = buildToolFunctions(location);
  const messages: Anthropic.MessageParam[] = [{ role: "user", content: userMessage }];

  // The agent loop: keep going as long as Claude keeps asking for tools.
  while (true) {
    const response = await client.messages.create({
      model: "claude-haiku-4-5-20251001",
      max_tokens: 1500,
      system: buildSystemPrompt(location),
      tools: TOOLS,
      messages,
    });

    // stop_reason tells us WHY Claude stopped generating. We're always
    // expecting "tool_use" here -- either a data-gathering tool, or the
    // deliver_plan tool that ends the loop. If Claude ignores
    // instructions and writes plain text instead, we still return
    // something sane rather than crashing the API route.
    if (response.stop_reason !== "tool_use") {
      const block = response.content[0];
      const text = block.type === "text" ? block.text : "Sorry, I couldn't put together a plan.";
      return { reasoning: text, stops: [], backup: { name: "", reason: "" } };
    }

    // Claude wants at least one tool run. Record its request in the
    // conversation history first.
    messages.push({ role: "assistant", content: response.content });

    // deliver_plan is Claude's final answer, not a real tool -- if it's
    // in this response, grab its input as the finished plan and stop.
    // (We don't bother sending a tool_result back for it since there's
    // nothing left for Claude to do.)
    const deliverBlock = response.content.find(
      (block) => block.type === "tool_use" && block.name === "deliver_plan"
    );
    if (deliverBlock && deliverBlock.type === "tool_use") {
      return deliverBlock.input as DayPlan;
    }

    // Otherwise, this response asked for one or more *real* tools (e.g.
    // weather AND places in the same turn). Run them concurrently with
    // Promise.all instead of one at a time -- they're independent API
    // calls, so there's no reason to make the user wait for each one
    // sequentially when Claude requests several in the same turn.
    const toolUseBlocks = response.content.filter(
      (block): block is Anthropic.ToolUseBlock => block.type === "tool_use"
    );
    const toolResults: Anthropic.ToolResultBlockParam[] = await Promise.all(
      toolUseBlocks.map(async (block) => {
        // Each tool function has its own input shape; Claude's
        // tool_use.input is untyped at compile time (same as Python's
        // **block.input).
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const toolFunction = toolFunctions[block.name as keyof typeof toolFunctions] as any;
        const result = await toolFunction(block.input);
        return {
          type: "tool_result" as const,
          tool_use_id: block.id,
          content: result,
        };
      })
    );
    messages.push({ role: "user", content: toolResults });

    // Loop back: Claude sees the tool result(s) and decides again --
    // ask for another tool, call deliver_plan, or (rarely) neither. We
    // don't know in advance how many times this will happen, which is
    // why it's a `while (true)` instead of a fixed number of steps.
  }
}
