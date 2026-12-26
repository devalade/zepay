import { cn } from "cn"
import type { ReactNode } from "react"

// True isometric: along the wall runs up to the right, out from it runs down to the right, and up is up.
const run = 0.866
const rise = 0.5
const tidy = (value: number): number => Math.round(value * 100) / 100

export const spot = (along: number, out: number, up: number): string => `${tidy((along + out) * run)} ${tidy((out - along) * rise - up)}`

export const outline = (...points: ReadonlyArray<readonly [along: number, out: number, up: number]>): string =>
  `M${points.map(([along, out, up]) => spot(along, out, up)).join("L")}Z`

type Span = readonly [from: number, to: number]

export type Tone = "shell" | "metal" | "cargo"

const tones = {
  shell: { top: "fill-shell-top", front: "fill-shell-front", side: "fill-shell-side", edge: "stroke-solid-line" },
  metal: { top: "fill-metal-top", front: "fill-metal-front", side: "fill-metal-side", edge: "stroke-solid-line" },
  cargo: { top: "fill-cargo-top", front: "fill-cargo-front", side: "fill-cargo-side", edge: "stroke-cargo-side" }
} as const satisfies Record<Tone, Record<"top" | "front" | "side" | "edge", string>>

export interface BoxProps {
  readonly along: Span
  readonly out: Span
  readonly up: Span
  readonly tone?: Tone
}

/** A solid box: the three faces the viewer sees, each in the tone its direction gives it. */
export const Box = ({ along: [left, right], out: [back, near], up: [foot, head], tone = "shell" }: BoxProps) => {
  const { top, front, side, edge } = tones[tone]
  return (
    <g className={edge}>
      <path className={side} d={outline([left, back, foot], [left, near, foot], [left, near, head], [left, back, head])} />
      <path className={front} d={outline([left, near, foot], [right, near, foot], [right, near, head], [left, near, head])} />
      <path className={top} d={outline([left, near, head], [right, near, head], [right, back, head], [left, back, head])} />
    </g>
  )
}

/** What a box keeps from the light on the floor under it. */
export const Shade = ({ along: [left, right], out: [back, near], reach, up = 0 }: { readonly along: Span; readonly out: Span; readonly reach: number; readonly up?: number }) => (
  <path
    className="fill-solid-shadow stroke-none"
    d={outline(
      [left, near, up],
      [right, near, up],
      [right, back, up],
      [right - reach, back - reach * 0.4, up],
      [left - reach, back - reach * 0.4, up],
      [left - reach, near - reach * 0.4, up]
    )}
  />
)

interface FaceProps {
  readonly className?: string
  readonly children: ReactNode
}

/** Draws on a face that looks at the viewer. Across is along the wall, and up is negative, as in any picture. */
export const Front = ({ out, className, children }: FaceProps & { readonly out: number }) => (
  <g className={cn(className)} transform={`matrix(${run} ${-rise} 0 1 ${tidy(out * run)} ${tidy(out * rise)})`}>
    {children}
  </g>
)

/** Draws on a left side. Across is out from the wall. */
export const Side = ({ along, className, children }: FaceProps & { readonly along: number }) => (
  <g className={cn(className)} transform={`matrix(${run} ${rise} 0 1 ${tidy(along * run)} ${tidy(-along * rise)})`}>
    {children}
  </g>
)

/** Draws on a level surface. Across is along the wall, down is out from it. */
export const Top = ({ up, className, children }: FaceProps & { readonly up: number }) => (
  <g className={cn(className)} transform={`matrix(${run} ${-rise} ${run} ${rise} 0 ${tidy(-up)})`}>
    {children}
  </g>
)
