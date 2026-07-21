# CLAUDE.md — Day Planner Agent

## About me
- I'm a Product Manager learning to build AI agents and tools hands-on, from 0 to 1.
- My real goal is to build the skillset of an "AI Product Builder." Working code matters less to me than **understanding** what we build and why.
- I have never built an agent before. Don't assume prior agent-building knowledge — explain concepts as we go.

## How I want you to work with me
- **Go one small step at a time. Do NOT build the whole app in one shot.** Follow the build plan below, one rung per step.
- After each step, walk me through what you wrote and why, in plain language. Always point out **where the agent loop is and what makes it stop.**
- When you introduce a new concept (tool use, the agent loop, memory, evals, MCP), give me a short plain-English explainer *before* the code.
- Prefer clarity over cleverness. Readable, well-commented code beats clever, concise code.
- When there's a design decision (library, file structure, model choice), lay out the options and give me your recommendation with a reason. Treat me like a PM who can weigh tradeoffs.
- Ask me before adding new dependencies or making structural changes.

## The project
A personal "day planner" agent that solves a real problem I have: I wake up with a free day and no idea how to spend it. Given the day and how I'm feeling, the agent should produce a **concrete plan** — not a list of links — e.g. a café in the morning, a walk, a free local event in the afternoon, with reasoning and a backup option.

## How it should work
- **Inputs:** today's date and day-of-week (automatic), plus my mood / energy / solo-vs-social / budget (I provide these).
- **The brain:** the agent calls the Anthropic API (Claude) and decides *which tools to use* based on how I feel. Restless-and-social should pull events; drained-and-quiet should pull cafés and parks.
- **Tools it calls:**
  - **Weather** — Open-Meteo (no API key). Tells it whether it's an indoor or outdoor day.
  - **Events** — Ticketmaster Discovery API (free developer key). Concerts, festivals, markets nearby.
  - **Places** — Google Places (free tier). Cafés, shops, parks, walkable spots.
- **Output:** a written plan for the day with 2–3 stops, reasoning tied to the weather and my mood, and one backup plan.

## Tech choices (open to your advice)
- **Language:** Python (beginner-friendly).
- **Anthropic SDK** for the API calls. Start with the cheapest model (Haiku) for testing to keep costs near zero.
- Keep all API keys in a `.env` file, never hard-coded. Remind me to add `.env` to `.gitignore`.

## Build plan (build in this order, one rung per step)
0. **Hello brain** — a script that calls the Anthropic API and prints a one-sentence response. Confirm my API key works.
1. **One tool** — add a `get_weather` tool (Open-Meteo) and wire up tool use so the model *decides* when to call it. Test with: "should I go outside today?"
2. **The loop** — let the model call tools repeatedly until it has what it needs, and add my mood/energy as input.
3. **More tools** — add events (Ticketmaster) and places (Google Places).
4. **The plan** — shape the final output into a real day plan: 2–3 stops, reasoning, and a backup option.
5. **Later** — add memory (what I actually did and whether I liked it) and a small eval set to check the plans are ones I'd genuinely follow.

**Start at Rung 0 unless I say otherwise.**
