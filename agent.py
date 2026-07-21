"""
Day Planner Agent.

Built up rung by rung:
- Rung 1: one tool (get_weather), Claude decides when to call it.
- Rung 2: a real loop -- Claude can call tools repeatedly, not just once.
- Rung 3: more tools -- search_events (Tavily) and find_places (Google
  Places), plus a system prompt (build_system_prompt) locking in the
  output shape: reasoning + 2-3 named stops + one backup.
- Extension: a time window input (e.g. "6pm-10pm tonight") so the plan
  fits the time actually available, and a flexible LOCATION (geocoded
  via set_location) so you can plan a day trip somewhere other than
  your default city.
"""

import os
from datetime import datetime

import requests
from dotenv import load_dotenv
from anthropic import Anthropic

load_dotenv()
client = Anthropic(api_key=os.environ["ANTHROPIC_API_KEY"])

# LOCATION is the place we're planning around *for this run*. It starts
# as a default (San Jose) but set_location() below overwrites it in
# place once the user tells us where they actually want to plan --
# e.g. "San Francisco" for a day trip. get_weather/find_places always
# read whatever is currently in this dict at call time.
LOCATION = {
    "label": "San Jose, CA 95117",
    "latitude": 37.3108,
    "longitude": -121.9623,
}


def set_location(place_name: str) -> None:
    """
    Looks up a place name (city, neighborhood, zip) using Open-Meteo's
    free geocoding API -- no key needed, same provider as get_weather --
    and updates LOCATION in place. Raises ValueError if nothing matches,
    so the caller can fall back to the existing default.
    """
    response = requests.get(
        "https://geocoding-api.open-meteo.com/v1/search",
        params={"name": place_name, "count": 1},
    )
    results = response.json().get("results")
    if not results:
        raise ValueError(f"couldn't find a location matching '{place_name}'")

    match = results[0]
    label = match["name"]
    if match.get("admin1"):
        label += f", {match['admin1']}"
    LOCATION["label"] = label
    LOCATION["latitude"] = match["latitude"]
    LOCATION["longitude"] = match["longitude"]

# Open-Meteo reports weather as a numeric "WMO weather code" instead of
# a word. This dict translates the codes we're likely to see into
# plain English. (Full list: https://open-meteo.com/en/docs -> WMO codes)
WEATHER_CODES = {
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
}


def get_weather() -> str:
    """
    Calls the Open-Meteo API (no key needed) and returns a short plain-
    English string describing today's current weather at LOCATION.
    This is the *real* function that runs on our machine -- Claude never
    talks to Open-Meteo directly, it only ever sees this function's
    return value.
    """
    response = requests.get(
        "https://api.open-meteo.com/v1/forecast",
        params={
            "latitude": LOCATION["latitude"],
            "longitude": LOCATION["longitude"],
            "current": "temperature_2m,weather_code",
            "temperature_unit": "fahrenheit",
        },
    )
    data = response.json()["current"]
    condition = WEATHER_CODES.get(data["weather_code"], "unknown conditions")
    return f"{LOCATION['label']}: {data['temperature_2m']}°F, {condition}."


# This is how we *describe* the tool to Claude -- name, plain-English
# description (Claude uses this to decide WHEN to call it), and an
# input_schema. Our tool happens to need no inputs since the location
# is hardcoded, so the schema just says "no properties required."
weather_tool = {
    "name": "get_weather",
    "description": (
        "Get the current weather for the user's location for today "
        "(see their message for which city/place that is). Use this "
        "whenever the user asks about weather, whether to go outside, "
        "or anything that depends on current conditions."
    ),
    "input_schema": {
        "type": "object",
        "properties": {},
    },
}


def search_events(query: str) -> str:
    """
    Calls the Tavily search API with a query Claude wrote itself (e.g.
    "free community events in San Jose CA this weekend") and returns a
    short summary of the top results -- title, snippet, and link, pulled
    from local news sites, city calendars, community boards, etc.
    """
    response = requests.post(
        "https://api.tavily.com/search",
        json={
            "api_key": os.environ["TAVILY_API_KEY"],
            "query": query,
            "max_results": 5,
        },
    )
    results = response.json().get("results", [])
    if not results:
        return "No events found for that search."

    lines = []
    for r in results:
        snippet = r["content"][:200].replace("\n", " ")
        lines.append(f"- {r['title']}: {snippet}... ({r['url']})")
    return "\n".join(lines)


# Unlike get_weather, this tool takes a real input: "query". Claude
# writes the actual search string itself based on the user's mood/
# social/budget -- we don't hardcode what it searches for.
events_tool = {
    "name": "search_events",
    "description": (
        "Search the web for free or low-cost local community events -- "
        "markets, festivals, meetups, pop-ups, city-organized happenings. "
        "Prefer this over ticketed concerts/shows. Use when the user "
        "wants something social or is curious what's happening locally. "
        "Write a specific search query including the user's stated "
        "location (see their message) and a time frame (e.g. 'this weekend')."
    ),
    "input_schema": {
        "type": "object",
        "properties": {
            "query": {
                "type": "string",
                "description": "The search query to run, e.g. 'free community events San Jose CA this weekend'",
            },
        },
        "required": ["query"],
    },
}

def find_places(query: str) -> str:
    """
    Calls the new Google Places API (Text Search) with a natural-language
    query Claude wrote itself (e.g. "quiet coffee shop" or "walkable
    park"), biased toward LOCATION, and returns a short summary
    of real places: name, rating, address.
    """
    response = requests.post(
        "https://places.googleapis.com/v1/places:searchText",
        headers={
            "Content-Type": "application/json",
            "X-Goog-Api-Key": os.environ["GOOGLE_PLACES_API_KEY"],
            # The new Places API requires you to explicitly list which
            # fields you want back -- it doesn't return everything by
            # default the way the legacy API did.
            "X-Goog-FieldMask": "places.displayName,places.formattedAddress,places.rating",
        },
        json={
            "textQuery": query,
            "locationBias": {
                "circle": {
                    "center": {
                        "latitude": LOCATION["latitude"],
                        "longitude": LOCATION["longitude"],
                    },
                    "radius": 8000.0,  # ~5 miles
                }
            },
            "pageSize": 5,
        },
    )
    data = response.json()

    # If the API key doesn't match this API version (e.g. it's a legacy-
    # only key), Google returns an "error" object instead of "places".
    # We surface that message instead of crashing, so it's obvious what
    # to fix.
    if "error" in data:
        return f"Places search failed: {data['error'].get('message', 'unknown error')}"

    places = data.get("places", [])
    if not places:
        return "No places found for that search."

    lines = []
    for p in places:
        name = p.get("displayName", {}).get("text", "Unknown")
        address = p.get("formattedAddress", "address unavailable")
        rating = p.get("rating", "no rating")
        lines.append(f"- {name} ({rating}⭐): {address}")
    return "\n".join(lines)


places_tool = {
    "name": "find_places",
    "description": (
        "Search for real cafes, parks, shops, or other points of interest "
        "near the user's stated location (see their message) using "
        "Google Places. Use this when the user wants a concrete place to "
        "go -- e.g. a quiet cafe for a low-energy morning, a park for a "
        "walk, a bookstore to browse. Write a specific, natural-language "
        "query, and include the location if it's not obvious from context."
    ),
    "input_schema": {
        "type": "object",
        "properties": {
            "query": {
                "type": "string",
                "description": "What kind of place to search for, e.g. 'quiet coffee shop' or 'walkable park'",
            },
        },
        "required": ["query"],
    },
}

# TOOLS lists every tool Claude is allowed to call. TOOL_FUNCTIONS maps
# each tool's name to the real Python function that runs it.
TOOLS = [weather_tool, events_tool, places_tool]
TOOL_FUNCTIONS = {
    "get_weather": get_weather,
    "search_events": search_events,
    "find_places": find_places,
}


# The system prompt is separate from the user's message -- it's sent on
# every request and shapes HOW Claude answers, not WHAT it answers.
# This is where we lock in the actual output shape from the project
# brief: reasoning + 2-3 concrete stops + one backup, instead of
# whatever loose format Claude might otherwise pick.
#
# This is a function (not a constant) because it needs to read LOCATION
# at call time -- by the time ask_agent() runs, set_location() may have
# already changed it away from the default (e.g. to San Francisco).
def build_system_prompt() -> str:
    return f"""You are a personal day-planning agent for a user planning \
around {LOCATION['label']} today. You have tools for real-time weather, \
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
in your answer -- write as if you already know the area."""


def build_prompt(mood: str, energy: str, social: str, budget: str, time_window: str) -> str:
    """Combines today's real date/day with the user's stated inputs
    into one message for Claude."""
    today = datetime.now().strftime("%A, %B %d, %Y")  # e.g. "Monday, July 20, 2026"
    return (
        f"Today is {today}. Help me plan my day.\n"
        f"Location: {LOCATION['label']}\n"
        f"Mood: {mood}\n"
        f"Energy level: {energy}\n"
        f"Solo or social: {social}\n"
        f"Budget: {budget}\n"
        f"Available time window: {time_window}\n"
    )


def ask_agent(user_message: str) -> str:
    messages = [{"role": "user", "content": user_message}]

    # The agent loop: keep going as long as Claude keeps asking for tools.
    while True:
        response = client.messages.create(
            model="claude-haiku-4-5-20251001",
            max_tokens=800,
            system=build_system_prompt(),
            tools=TOOLS,
            messages=messages,
        )

        # stop_reason tells us WHY Claude stopped generating.
        # Anything other than "tool_use" means Claude is done -- exit the
        # loop and return its answer.
        if response.stop_reason != "tool_use":
            return response.content[0].text

        # Claude wants at least one tool run. Record its request in the
        # conversation history first.
        messages.append({"role": "assistant", "content": response.content})

        # A single response can ask for more than one tool call (e.g.
        # weather AND events in the same turn), so we handle all of them
        # before looping back to Claude.
        tool_results = []
        for block in response.content:
            if block.type == "tool_use":
                tool_function = TOOL_FUNCTIONS[block.name]
                # block.input is a dict of whatever arguments Claude chose
                # to pass, matching the tool's input_schema (e.g.
                # {"query": "..."} for search_events, {} for get_weather).
                result = tool_function(**block.input)
                tool_results.append({
                    "type": "tool_result",
                    "tool_use_id": block.id,
                    "content": result,
                })
        messages.append({"role": "user", "content": tool_results})

        # Loop back: Claude sees the tool result(s) and decides again --
        # ask for another tool, or finish. We don't know in advance how
        # many times this will happen, which is why it's a `while True`
        # instead of a fixed number of steps.


if __name__ == "__main__":
    location_input = input(
        f"Where do you want to plan around today? (default: {LOCATION['label']}) "
    )
    if location_input.strip():
        try:
            set_location(location_input)
        except ValueError as e:
            print(f"({e} -- using default: {LOCATION['label']})")

    mood = input("How are you feeling right now? ")
    energy = input("Energy level (low/medium/high)? ")
    social = input("Solo or social today? ")
    budget = input("Budget (free/cheap/splurge)? ")
    time_window = input("What time window are you free (e.g. '6pm-10pm tonight' or 'all day')? ")

    prompt = build_prompt(mood, energy, social, budget, time_window)
    answer = ask_agent(prompt)
    print("\n" + answer)
