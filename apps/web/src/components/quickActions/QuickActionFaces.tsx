import { cn } from "../../lib/utils";

const STROKE = {
  fill: "none",
  stroke: "currentColor",
  strokeLinecap: "round",
  strokeLinejoin: "round",
} as const;

export type CarMood = "asleep" | "shivering" | "cozy" | "sad";

/** A little car seen from the front. Its headlights are its eyes, and it naps until it is needed. */
export function CarFace({ mood, className }: { mood: CarMood; className?: string }) {
  const steaming = mood === "shivering" || mood === "cozy";
  return (
    <svg aria-hidden className={cn("overflow-visible", className)} viewBox="0 0 48 34">
      {steaming ? (
        <g {...STROKE} className="text-tile-waiting" strokeWidth={1.8}>
          {[17, 24, 31].map((x, index) => (
            <path
              className={cn(mood === "shivering" && "animate-car-steam motion-reduce:animate-none")}
              d={`M${x} 5.2c-1.6-1.3 1.6-2.7 0-4.2`}
              key={x}
              style={{ animationDelay: `${index * 180}ms` }}
            />
          ))}
        </g>
      ) : null}
      <g className={cn(mood === "shivering" && "animate-car-shiver motion-reduce:animate-none")}>
        <rect className="fill-foreground/55" height="6" rx="2" width="6.5" x="8" y="27" />
        <rect className="fill-foreground/55" height="6" rx="2" width="6.5" x="33.5" y="27" />
        <rect className="fill-tile-waiting" height="4" rx="2" width="5" x="3.5" y="13.5" />
        <rect className="fill-tile-waiting" height="4" rx="2" width="5" x="39.5" y="13.5" />
        <path
          className="fill-tile-waiting"
          d="M16.5 7h15a4 4 0 0 1 3.7 2.5l2.6 6.4A6.5 6.5 0 0 1 43 22.3v2.7a4.5 4.5 0 0 1-4.5 4.5h-29A4.5 4.5 0 0 1 5 25v-2.7a6.5 6.5 0 0 1 5.2-6.4l2.6-6.4A4 4 0 0 1 16.5 7Z"
        />
        <path
          className="fill-background/75"
          d="M17.3 9.3h13.4a2 2 0 0 1 1.9 1.3l1.7 4.5H13.7l1.7-4.5a2 2 0 0 1 1.9-1.3Z"
        />
        <path className="stroke-white/50" d="m19.5 13 1.8-2" fill="none" strokeLinecap="round" />
        <CarEyes mood={mood} />
        {mood === "cozy" ? (
          <g className="fill-rose-200/70">
            <ellipse cx="10.3" cy="25.6" rx="2.3" ry="1.3" />
            <ellipse cx="37.7" cy="25.6" rx="2.3" ry="1.3" />
          </g>
        ) : null}
        <path
          {...STROKE}
          className="text-white"
          d={
            mood === "sad"
              ? "M21.5 26.6q2.5-2.4 5 0"
              : mood === "shivering"
                ? "m20 25.4 1.6-1.2 1.6 1.2 1.6-1.2 1.6 1.2 1.6-1.2"
                : "M21 24.2q3 2.7 6 0"
          }
          strokeWidth={1.7}
        />
      </g>
    </svg>
  );
}

function CarEyes({ mood }: { mood: CarMood }) {
  if (mood === "cozy") {
    return (
      <path
        {...STROKE}
        className="text-white"
        d="M11 22.3q2.5-3.4 5 0M32 22.3q2.5-3.4 5 0"
        strokeWidth={2}
      />
    );
  }
  const open = (
    <g
      className={cn(
        mood === "asleep" && "hidden group-hover/quick:block group-focus-visible/quick:block",
      )}
    >
      <circle className="fill-white" cx="13.5" cy="21" r="3.3" />
      <circle className="fill-white" cx="34.5" cy="21" r="3.3" />
      <circle className="fill-black/80" cx="14.2" cy="21.2" r="1.6" />
      <circle className="fill-black/80" cx="33.8" cy="21.2" r="1.6" />
    </g>
  );
  if (mood !== "asleep") return open;
  return (
    <>
      <path
        {...STROKE}
        className="text-white group-hover/quick:hidden group-focus-visible/quick:hidden"
        d="M11 20.7q2.5 2.5 5 0M32 20.7q2.5 2.5 5 0"
        strokeWidth={2}
      />
      {open}
    </>
  );
}

/** A wall outlet, which already has a face. Its eyes are open while the power is on. */
export function OutletFace({ on, className }: { on: boolean; className?: string }) {
  return (
    <svg aria-hidden className={cn("overflow-visible", className)} viewBox="0 0 34 34">
      {on ? (
        <path
          {...STROKE}
          className="text-warning"
          d="M2.5 9 .8 7.8M2.5 25 .8 26.2M31.5 9l1.7-1.2M31.5 25l1.7 1.2"
          strokeWidth={1.8}
        />
      ) : null}
      <rect
        className={on ? "fill-warning" : "fill-foreground/20"}
        height="28"
        rx="8.5"
        width="24"
        x="5"
        y="3"
      />
      <g className={on ? "fill-background" : "fill-foreground/65"}>
        {on ? (
          <>
            <rect height="7" rx="1.5" width="3" x="10.7" y="9.5" />
            <rect height="7" rx="1.5" width="3" x="20.3" y="9.5" />
          </>
        ) : (
          <>
            <rect height="2" rx="1" width="5" x="9.7" y="13" />
            <rect height="2" rx="1" width="5" x="19.3" y="13" />
          </>
        )}
        <path d={on ? "M13.5 20.5h7a3.5 4.2 0 0 1-7 0Z" : "M15 21h4a2 2.3 0 0 1-4 0Z"} />
      </g>
    </svg>
  );
}
