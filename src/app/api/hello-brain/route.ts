// Rung 0 (TypeScript): Hello Brain.
//
// Same goal as the original Python hello_brain.py -- send one message
// to Claude, print/return the reply. No tools, no loop yet. This just
// proves the wiring (API key -> Anthropic SDK -> Claude -> response)
// works in the Next.js stack.
//
// This file lives at src/app/api/hello-brain/route.ts, so Next.js
// automatically serves it at the URL /api/hello-brain. Exporting a
// function named GET means it responds to HTTP GET requests. This code
// only ever runs on the server -- the browser never sees it, which is
// why it's safe to read process.env.ANTHROPIC_API_KEY here.

import Anthropic from "@anthropic-ai/sdk";
import { NextResponse } from "next/server";

const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });

export async function GET() {
  const response = await client.messages.create({
    model: "claude-haiku-4-5-20251001", // cheapest current model, good for testing
    max_tokens: 100,
    messages: [
      { role: "user", content: "In one sentence, say hello and confirm you're working." },
    ],
  });

  // response.content is an array of content blocks; for a plain text
  // reply there's just one block, and .text holds the actual string.
  const block = response.content[0];
  const text = block.type === "text" ? block.text : "";

  return NextResponse.json({ text });
}
