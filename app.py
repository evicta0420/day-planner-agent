"""
Frontend for the Day Planner Agent, built with Streamlit.

This file has no agent logic of its own -- it just imports the pieces
we already built in agent.py (ask_agent, build_prompt, set_location,
LOCATION) and wraps them in a form. Streamlit re-runs this whole file
top-to-bottom every time you interact with a widget (like clicking the
button), which is why all the logic lives inside the `if st.button(...)`
block below.
"""

import os

import streamlit as st

# On Streamlit Cloud, secrets you enter in the dashboard are only
# exposed through st.secrets -- NOT automatically as environment
# variables. agent.py reads keys via os.environ (so it also works when
# run locally via .env), so we copy st.secrets into os.environ here,
# before agent.py is imported. Locally there's no secrets.toml file, so
# st.secrets raises instead of just being empty -- that's expected when
# running locally, since .env covers local dev instead.
try:
    for key, value in st.secrets.items():
        os.environ.setdefault(key, str(value))
except st.errors.StreamlitSecretNotFoundError:
    pass

from agent import LOCATION, ask_agent, build_prompt, set_location

st.title("Day Planner Agent")
st.caption("Tell me how you're feeling, and I'll build you a real plan.")

location_input = st.text_input(
    "Where do you want to plan around today?", value=LOCATION["label"]
)
mood = st.text_input("How are you feeling right now?", placeholder="e.g. restless, tired, curious")
energy = st.selectbox("Energy level", ["low", "medium", "high"])
social = st.selectbox("Solo or social today?", ["solo", "social"])
budget = st.selectbox("Budget", ["free", "cheap", "splurge"])
time_window = st.text_input(
    "What time window are you free?", placeholder="e.g. '6pm-10pm tonight' or 'all day'"
)

if st.button("Plan my day"):
    # Only re-geocode if the user actually changed the location field --
    # avoids an unnecessary API call when it's still the default.
    if location_input.strip() and location_input != LOCATION["label"]:
        try:
            set_location(location_input)
        except ValueError as e:
            st.warning(f"{e} -- using {LOCATION['label']} instead.")

    with st.spinner("Thinking through your day..."):
        prompt = build_prompt(mood, energy, social, budget, time_window)
        answer = ask_agent(prompt)

    st.markdown(answer)
