"use client";

import { useState } from "react";
import type { DayPlan, PlanStop } from "@/lib/agent";

// A plain <img> (not next/image) is deliberate here: stop images come
// from arbitrary external sites (search results, Google Places), so
// there's no fixed set of domains to allow-list the way next/image
// requires. onError hides a broken image instead of showing a broken-
// image icon.
function StopImage({ src, alt }: { src: string; alt: string }) {
  const [broken, setBroken] = useState(false);
  if (broken) return null;
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={src}
      alt={alt}
      onError={() => setBroken(true)}
      className="h-40 w-full rounded-t-md object-cover"
      loading="lazy"
    />
  );
}

function OpenNowBadge({ openNow }: { openNow?: boolean }) {
  if (openNow === undefined) return null;
  return (
    <span
      className={`rounded-full px-2 py-0.5 text-xs font-medium ${
        openNow
          ? "bg-green-100 text-green-800 dark:bg-green-900 dark:text-green-200"
          : "bg-red-100 text-red-800 dark:bg-red-900 dark:text-red-200"
      }`}
    >
      {openNow ? "Open now" : "Closed now"}
    </span>
  );
}

function StopCard({ stop }: { stop: PlanStop }) {
  return (
    <div className="overflow-hidden rounded-md border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900">
      {stop.imageUrl && <StopImage src={stop.imageUrl} alt={stop.name} />}
      <div className="flex flex-col gap-2 p-4">
        <div className="flex items-start justify-between gap-2">
          <h3 className="font-semibold text-black dark:text-zinc-50">
            {stop.sourceType === "event" ? "🎉 " : "📍 "}
            {stop.name}
          </h3>
          <span className="shrink-0 rounded-full bg-zinc-100 dark:bg-zinc-800 px-2 py-0.5 text-xs font-medium text-zinc-700 dark:text-zinc-300">
            {stop.time}
          </span>
        </div>

        <p className="text-sm text-zinc-600 dark:text-zinc-400">{stop.reason}</p>

        <div className="flex flex-wrap items-center gap-2">
          {stop.rating !== undefined && (
            <span className="text-xs text-zinc-600 dark:text-zinc-400">⭐ {stop.rating}</span>
          )}
          <OpenNowBadge openNow={stop.openNow} />
        </div>

        {stop.address && <p className="text-xs text-zinc-500 dark:text-zinc-500">{stop.address}</p>}

        {stop.mapsUrl && (
          <a
            href={stop.mapsUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="mt-1 text-sm font-medium text-blue-600 dark:text-blue-400 hover:underline"
          >
            View on Google Maps →
          </a>
        )}
      </div>
    </div>
  );
}

export function PlanView({ plan }: { plan: DayPlan }) {
  // Claude falls back to a plain-text reasoning field with no stops if
  // it ever ignores instructions and doesn't call deliver_plan (see
  // askAgent's fallback in lib/agent.ts) -- show that gracefully
  // instead of rendering an empty stops section.
  if (plan.stops.length === 0) {
    return (
      <div className="mt-8 whitespace-pre-wrap rounded-md border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 p-5 text-black dark:text-zinc-50">
        {plan.reasoning}
      </div>
    );
  }

  return (
    <div className="mt-8 flex flex-col gap-5">
      <p className="text-zinc-700 dark:text-zinc-300">{plan.reasoning}</p>

      <div className="flex flex-col gap-4">
        {plan.stops.map((stop, i) => (
          <StopCard key={i} stop={stop} />
        ))}
      </div>

      {plan.backup.name && (
        <div className="rounded-md border border-dashed border-zinc-400 dark:border-zinc-600 p-4">
          <p className="text-xs font-semibold uppercase tracking-wide text-zinc-500 dark:text-zinc-500">
            Backup option
          </p>
          <p className="mt-1 font-medium text-black dark:text-zinc-50">{plan.backup.name}</p>
          <p className="text-sm text-zinc-600 dark:text-zinc-400">{plan.backup.reason}</p>
          {plan.backup.mapsUrl && (
            <a
              href={plan.backup.mapsUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-1 inline-block text-sm font-medium text-blue-600 dark:text-blue-400 hover:underline"
            >
              View on Google Maps →
            </a>
          )}
        </div>
      )}
    </div>
  );
}
