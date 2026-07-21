// Day Planner Agent -- core logic (TypeScript port of agent.py).
//
// Rung 1 (TypeScript): One Tool.
// Claude can now decide, on its own, whether it needs to check the
// weather before answering. We give it a get_weather tool; Claude reads
// the user's question and chooses whether to call it. Just like the
// Python version's Rung 1, this handles exactly one tool round-trip --
// the real repeatable loop comes in Rung 2.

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

export async function askAgent(userMessage: string): Promise<string> {
  const messages: Anthropic.MessageParam[] = [{ role: "user", content: userMessage }];

  // First call: Claude sees the question + the tool description, and
  // decides whether it needs to call the tool.
  let response = await client.messages.create({
    model: "claude-haiku-4-5-20251001",
    max_tokens: 500,
    tools: [weatherTool],
    messages,
  });

  // stop_reason tells us WHY Claude stopped generating.
  // "tool_use" means: "I want to call a tool before I finish answering."
  // Anything else (e.g. "end_turn") means Claude is done -- no loop needed.
  if (response.stop_reason === "tool_use") {
    // Add Claude's tool request to the conversation history.
    messages.push({ role: "assistant", content: response.content });

    // Find the tool_use block and actually run the real function.
    for (const block of response.content) {
      if (block.type === "tool_use" && block.name === "get_weather") {
        const result = await getWeather();

        // Send the real result back to Claude as a "tool_result".
        messages.push({
          role: "user",
          content: [
            {
              type: "tool_result",
              tool_use_id: block.id,
              content: result,
            },
          ],
        });
      }
    }

    // Second call: Claude now has the weather data and writes its
    // actual answer. This is where it STOPS -- we don't check
    // stop_reason again because Rung 1 only allows one tool round-trip.
    response = await client.messages.create({
      model: "claude-haiku-4-5-20251001",
      max_tokens: 500,
      tools: [weatherTool],
      messages,
    });
  }

  const block = response.content[0];
  return block.type === "text" ? block.text : "";
}
