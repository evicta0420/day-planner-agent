// The "use client" directive at the top of a file makes it a Client
// Component -- one that runs in the browser like normal React, so it
// can use hooks (useState) and respond to clicks/typing. Without this,
// Next.js treats the file as a Server Component, which renders once on
// the server and can't be interactive.
"use client";

import { useState } from "react";
import type { DayPlan } from "@/lib/agent";
import { PlanView } from "@/components/PlanView";

export default function Home() {
  // useState gives this component a piece of memory that survives
  // between re-renders. Calling setMood(...) updates `mood` AND tells
  // React to re-render this component with the new value -- that's
  // what makes typing into the input actually show up on screen.
  const [location, setLocation] = useState("San Jose, CA 95117");
  const [mood, setMood] = useState("");
  const [energy, setEnergy] = useState("medium");
  const [social, setSocial] = useState("solo");
  const [budget, setBudget] = useState("free");
  const [timeWindow, setTimeWindow] = useState("");
  const [plan, setPlan] = useState<DayPlan | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault(); // stop the browser's default "reload the page" form behavior
    setLoading(true);
    setPlan(null);
    setError("");

    try {
      const response = await fetch("/api/plan", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ location, mood, energy, social, budget, timeWindow }),
      });
      const data = await response.json();

      if (!response.ok) {
        setError(data.error ?? "Something went wrong. Please try again.");
      } else {
        setPlan(data.plan);
      }
    } catch {
      setError("Couldn't reach the server. Check your connection and try again.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen bg-zinc-50 dark:bg-black px-6 py-16">
      <main className="mx-auto max-w-xl">
        <h1 className="text-3xl font-semibold text-black dark:text-zinc-50">Day Planner Agent</h1>
        <p className="mt-2 text-zinc-600 dark:text-zinc-400">
          Tell me how you&apos;re feeling, and I&apos;ll build you a real plan.
        </p>

        <form onSubmit={handleSubmit} className="mt-8 flex flex-col gap-5">
          <label className="flex flex-col gap-1">
            <span className="text-sm font-medium text-black dark:text-zinc-50">
              Where do you want to plan around today?
            </span>
            <input
              value={location}
              onChange={(e) => setLocation(e.target.value)}
              placeholder="e.g. San Jose, CA or San Francisco"
              className="rounded-md border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-3 py-2 text-black dark:text-zinc-50"
            />
          </label>

          <label className="flex flex-col gap-1">
            <span className="text-sm font-medium text-black dark:text-zinc-50">
              How are you feeling right now?
            </span>
            <input
              value={mood}
              onChange={(e) => setMood(e.target.value)}
              placeholder="e.g. restless, tired, curious"
              className="rounded-md border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-3 py-2 text-black dark:text-zinc-50"
            />
          </label>

          <label className="flex flex-col gap-1">
            <span className="text-sm font-medium text-black dark:text-zinc-50">Energy level</span>
            <select
              value={energy}
              onChange={(e) => setEnergy(e.target.value)}
              className="rounded-md border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-3 py-2 text-black dark:text-zinc-50"
            >
              <option value="low">low</option>
              <option value="medium">medium</option>
              <option value="high">high</option>
            </select>
          </label>

          <label className="flex flex-col gap-1">
            <span className="text-sm font-medium text-black dark:text-zinc-50">
              Solo or social today?
            </span>
            <select
              value={social}
              onChange={(e) => setSocial(e.target.value)}
              className="rounded-md border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-3 py-2 text-black dark:text-zinc-50"
            >
              <option value="solo">solo</option>
              <option value="social">social</option>
            </select>
          </label>

          <label className="flex flex-col gap-1">
            <span className="text-sm font-medium text-black dark:text-zinc-50">Budget</span>
            <select
              value={budget}
              onChange={(e) => setBudget(e.target.value)}
              className="rounded-md border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-3 py-2 text-black dark:text-zinc-50"
            >
              <option value="free">free</option>
              <option value="cheap">cheap</option>
              <option value="splurge">splurge</option>
            </select>
          </label>

          <label className="flex flex-col gap-1">
            <span className="text-sm font-medium text-black dark:text-zinc-50">
              What time window are you free?
            </span>
            <input
              value={timeWindow}
              onChange={(e) => setTimeWindow(e.target.value)}
              placeholder="e.g. '6pm-10pm tonight' or 'all day'"
              className="rounded-md border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-3 py-2 text-black dark:text-zinc-50"
            />
          </label>

          <button
            type="submit"
            disabled={loading}
            className="mt-2 rounded-md bg-black dark:bg-zinc-50 px-4 py-2 font-medium text-white dark:text-black disabled:opacity-50"
          >
            {loading ? "Thinking through your day..." : "Plan my day"}
          </button>
        </form>

        {error && (
          <div className="mt-8 rounded-md border border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950 p-4 text-sm text-red-800 dark:text-red-200">
            {error}
          </div>
        )}

        {plan && <PlanView plan={plan} />}
      </main>
    </div>
  );
}
