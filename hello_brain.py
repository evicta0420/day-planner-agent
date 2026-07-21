"""
Rung 0: Hello Brain.

The goal of this script is the simplest possible thing: send one message
to Claude and print its reply. No tools, no loop yet -- just proving the
wiring (API key -> Anthropic SDK -> Claude -> response) works.
"""

import os
from dotenv import load_dotenv
from anthropic import Anthropic

# load_dotenv() reads the .env file in this folder and copies its values
# (like ANTHROPIC_API_KEY) into the environment, so we never hard-code
# the key in this file.
load_dotenv()

client = Anthropic(api_key=os.environ["ANTHROPIC_API_KEY"])

response = client.messages.create(
    model="claude-haiku-4-5-20251001",  # cheapest current model, good for testing
    max_tokens=100,
    messages=[
        {"role": "user", "content": "In one sentence, say hello and confirm you're working."}
    ],
)

# response.content is a list of content blocks; for a plain text reply
# there's just one block, and .text holds the actual string.
print(response.content[0].text)
