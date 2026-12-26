import { logoOf } from "@zepay/kit/parts/logos"
import { cn } from "cn"
import { memo } from "react"
import type { ReactNode } from "react"
import { MarkShape } from "#parts/mark.tsx"
import { bayOf, columns, dock, doorOut, floors, pitch, poseAt, providers } from "./route.ts"
import type { Pose, Run, Shown } from "./route.ts"
import { Box, Front, outline, Shade, Side, Top } from "./solid.tsx"

const wall = { along: [0, columns * pitch], out: [-52, 0], up: [30, 322] } as const
const plate = { along: [-22, 530], out: [-62, 54], up: [0, 30] } as const
const rail = { along: [-10, 518], out: [18, 28], up: [30, 34] } as const
const belt = { along: [224, 276], out: [48, 264], up: [38, floors.lower] } as const
const door = { left: [212, 224], right: [276, 288], out: [doorOut.back, doorOut.front], head: 88, top: 126 } as const
const legs = [68, 250] as const
const hole = { half: 30, height: 38, depth: 42 } as const
const cargo = { half: 21, depth: 30, height: 27 } as const

const numbers = (count: number): ReadonlyArray<number> => Array.from({ length: count }, (_, index) => index)
const seams = numbers(columns - 1).map((index) => (index + 1) * pitch)
const bays = providers.map((provider, index) => ({ ...provider, index, ...bayOf(index) }))

/** The opening of one bay, as the viewer sees it in the wall. */
const holeOf = (along: number, up: number): string =>
  outline([along - hole.half, 0, up], [along + hole.half, 0, up], [along + hole.half, 0, up + hole.height], [along - hole.half, 0, up + hole.height])

const Leg = ({ along, out }: { readonly along: number; readonly out: number }) => (
  <>
    <Box tone="metal" along={[along - 5, along + 5]} out={[out - 5, out + 5]} up={[0, 3]} />
    <Box tone="metal" along={[along - 3, along + 3]} out={[out - 3, out + 3]} up={[3, belt.up[0]]} />
  </>
)

/** Everything that never moves and stands behind the lift. */
const WallArt = () => (
  <>
    <Shade along={plate.along} out={plate.out} reach={10} />
    <Shade along={[door.left[0], door.right[1]]} out={door.out} reach={30} />
    <Shade along={belt.along} out={[62, belt.out[1]]} reach={16} />
    <Box {...plate} />
    <Front out={plate.out[1]} className="fill-none stroke-solid-line">
      <path d="M-22 -23H530" />
      {numbers(columns).map((column) => (
        <rect key={column} x={pitch / 2 + column * pitch - 20} y="-15" width="40" height="7" rx="2" className="fill-metal-front stroke-none" />
      ))}
    </Front>
    <Side along={plate.along[0]} className="fill-none stroke-solid-line">
      <path d="M-62 -23H54" />
    </Side>
    <Shade along={wall.along} out={wall.out} up={plate.up[1]} reach={10} />
    <Shade along={rail.along} out={rail.out} up={plate.up[1]} reach={5} />
    <Box {...wall} />
    <Side along={0} className="fill-none stroke-solid-line">
      <path d="M-52 -190H0M-52 -308H0" />
      <rect x="-44" y="-178" width="36" height="132" rx="3" />
      <path d="M-14 -122V-108" className="stroke-small" strokeWidth="2" strokeLinecap="round" />
      {numbers(6).map((slot) => (
        <rect key={slot} x="-38" y={-292 + slot * 9} width="24" height="3.6" rx="1.8" className="fill-solid-inside stroke-none" />
      ))}
    </Side>
    <Front out={0} className="fill-none stroke-solid-line">
      <path d={`M0 -190H500M0 -308H500${seams.map((along) => `M${along} -30V-308`).join("")}`} />
      <rect y="-322" width="500" height="6" className="fill-shell-side stroke-none" />
      {bays.map(({ index, along, up }) => (
        <g key={index} className="fill-metal-side stroke-none">
          <circle cx={along - 43} cy={-up - 104} r="1.3" />
          <circle cx={along + 43} cy={-up - 104} r="1.3" />
          <circle cx={along - 43} cy={-up + 2} r="1.3" />
          <circle cx={along + 43} cy={-up + 2} r="1.3" />
        </g>
      ))}
    </Front>
    <Box along={[-4, 504]} out={[-56, 4]} up={[322, 330]} />
    <Top up={330} className="fill-none stroke-solid-line">
      <rect x="4" y="-48" width="492" height="44" rx="3" className="opacity-50" />
    </Top>
  </>
)

const Wall = memo(WallArt)

const RailArt = () => (
  <>
    <Box tone="metal" {...rail} />
    <Box tone="metal" along={[rail.along[0] - 5, rail.along[0]]} out={[14, 32]} up={[30, 40]} />
    <Box tone="metal" along={[rail.along[1], rail.along[1] + 5]} out={[14, 32]} up={[30, 40]} />
    <Top up={plate.up[1]} className="fill-metal-side stroke-none">
      {numbers(columns).map((column) => (
        <circle key={column} cx={pitch / 2 + column * pitch} cy="46" r="1.8" />
      ))}
    </Top>
  </>
)

const Rail = memo(RailArt)

/** The way in: a belt through one door. */
const BeltArt = () => (
  <>
    <Box along={door.right} out={door.out} up={[0, door.head]} />
    {legs.map((out) => (
      <Leg key={`right-${out}`} along={270} out={out} />
    ))}
    {legs.map((out) => (
      <Leg key={`left-${out}`} along={230} out={out} />
    ))}
    <Box tone="metal" {...belt} />
    <Top up={belt.up[1]} className="fill-none stroke-solid-line">
      <rect x="229" y="52" width="42" height="208" rx="2" className="fill-shell-top" />
      {numbers(25).map((roller) => (
        <path key={roller} d={`M229 ${60 + roller * 8}H271`} className="opacity-60" />
      ))}
    </Top>
    <Side along={belt.along[0]} className="fill-solid-inside stroke-none">
      {numbers(13).map((bolt) => (
        <circle key={bolt} cx={56 + bolt * 16} cy="-43" r="1.6" />
      ))}
    </Side>
  </>
)

const Belt = memo(BeltArt)

const DoorArt = () => (
  <>
    <Box along={door.left} out={door.out} up={[0, door.head]} />
    <Box along={[204, 296]} out={[doorOut.back - 4, doorOut.front]} up={[door.head, door.top]} />
    <Front out={doorOut.front}>
      <g transform="translate(211 -119.5) scale(0.78)" className="stroke-none **:[vector-effect:none]!">
        <MarkShape />
      </g>
      <text x="241" y="-100.5" className="fill-foreground stroke-none font-display text-[19px] font-semibold tracking-[-0.02em]">
        Zepay
      </text>
    </Front>
  </>
)

const Door = memo(DoorArt)

/** The parts of a payment between two distances from the wall, so whatever it passes through can be drawn in between. */
const Parcel = ({ pose, sale, from, to }: Shown & { readonly from: number; readonly to: number }) => {
  const { along, out, up } = pose.parcel
  const back = Math.max(from, out - cargo.depth / 2)
  const near = Math.min(to, out + cargo.depth / 2)
  if (near <= back) {
    return null
  }
  const logo = sale.mark === "card" ? undefined : logoOf(sale.mark)
  return (
    <>
      <Box tone="cargo" along={[along - cargo.half, along + cargo.half]} out={[back, near]} up={[up, up + cargo.height]} />
      <path className="fill-cargo-front stroke-none" d={outline([along - 3, near, up + cargo.height], [along + 3, near, up + cargo.height], [along + 3, back, up + cargo.height], [along - 3, back, up + cargo.height])} />
      <Front out={near}>
        <g transform={`translate(${along} ${-up - cargo.height / 2})`} className="stroke-none">
          <rect x="-15" y="-9.5" width="30" height="19" rx="2.5" className="fill-shell-top" />
          {logo === undefined ? (
            <g className="fill-none stroke-foreground">
              <rect x="-9" y="-6" width="18" height="12" rx="2" />
              <path d="M-9 -2H9" strokeWidth="2" />
            </g>
          ) : (
            <image href={logo} x="-13" y="-8" width="26" height="16" />
          )}
        </g>
      </Front>
    </>
  )
}

type Standing = "ready" | "chosen" | "down"

const strokeOf = { ready: undefined, chosen: "stroke-primary", down: "stroke-destructive" } as const satisfies Record<Standing, string | undefined>
const nameTone = { ready: undefined, chosen: "fill-primary", down: "fill-destructive" } as const satisfies Record<Standing, string | undefined>

const standingOf = (kind: string, run: Run, pose: Pose): Standing => {
  if (pose.fell && kind === run.fallen) {
    return "down"
  }
  return pose.arrived && kind === run.taker ? "chosen" : "ready"
}

/** One bay: what is inside it, the payment if it is there, and the shutter in front. */
const Bay = ({ index, open, standing, children }: { readonly index: number; readonly open: number; readonly standing: Standing; readonly children: ReactNode }) => {
  const bay = bays[index]
  if (bay === undefined) {
    return null
  }
  const { along, up, brand, name } = bay
  const right = along + hole.half
  const lip = hole.height - 4
  const lowered = (1 - open) * lip
  const logo = logoOf(brand)
  const able = open > 0.5
  const marked = standing !== "ready"
  return (
    <>
      <clipPath id={`bay-${index}`}>
        <path d={holeOf(along, up)} />
      </clipPath>
      <g clipPath={`url(#bay-${index})`}>
        <path className="fill-solid-inside stroke-none" d={holeOf(along, up)} />
        <path className="fill-metal-side stroke-solid-line" d={outline([right, 0, up], [right, -hole.depth, up], [right, -hole.depth, up + hole.height], [right, 0, up + hole.height])} />
        <path className="fill-metal-front stroke-solid-line" d={outline([along - hole.half, 0, up], [right, 0, up], [right, -hole.depth, up], [along - hole.half, -hole.depth, up])} />
        {children}
        <Front out={0}>
          <g transform={`translate(${along - hole.half} ${lowered - up - hole.height})`} className="stroke-solid-line">
            <rect y={-lip} width={hole.half * 2} height={lip + 4} className="fill-metal-top" />
            <path d={numbers(4).map((slat) => `M0 ${-(slat + 1) * 6.8}H60`).join("")} />
            <rect width={hole.half * 2} height="4" className="fill-metal-side" />
          </g>
        </Front>
      </g>
      <path d={holeOf(along, up)} className={cn("fill-none transition-[stroke] duration-300", strokeOf[standing] ?? "stroke-small")} strokeWidth={marked ? 2 : 1} />
      <Box along={[along - 34, along + 34]} out={[0, 5]} up={[up + hole.height, up + hole.height + 7]} />
      <Box tone="metal" along={[along - 34, along + 34]} out={[0, 4]} up={[up - 4, up]} />
      <Front out={0}>
        <g transform={`translate(${along} ${-up})`}>
          <text
            y="-51"
            textAnchor="middle"
            className={cn("hidden stroke-none text-[10.5px] font-medium transition-[fill] duration-300 sm:block", nameTone[standing] ?? (able ? "fill-foreground" : "fill-faint"))}
          >
            {name}
          </text>
          <g className="origin-[0px_-64px] max-sm:translate-y-[12px] max-sm:scale-[1.22]">
            <rect x="-22.5" y="-104.5" width="42" height="42" rx="9" className="fill-metal-side stroke-none" />
            <rect x="-21" y="-106" width="42" height="42" rx="9" strokeWidth={marked ? 2 : 1} className={cn("fill-shell-top transition-[stroke] duration-300", strokeOf[standing] ?? "stroke-solid-line")} />
            <image href={logo} x="-15" y="-100" width="30" height="30" className={cn("transition-opacity duration-300", able ? "opacity-100" : standing === "down" ? "opacity-50" : "opacity-25")} />
          </g>
        </g>
      </Front>
    </>
  )
}

/** Runs along the rail and up its mast, with the payment on its cradle. */
const Lift = ({ along, up, lit }: { readonly along: number; readonly up: number; readonly lit: number }) => {
  const mast = [along + 27, along + 34] as const
  return (
    <>
      <Shade along={[along - 28, along + 42]} out={[10, 38]} up={plate.up[1]} reach={6} />
      <Box tone="metal" along={[along - 28, along + 42]} out={[10, 38]} up={[34.5, 41]} />
      <Side along={along - 28} className="fill-solid-inside stroke-none">
        <circle cx="24" cy="-38" r="2" />
      </Side>
      <Front out={38} className="fill-solid-inside stroke-none">
        <circle cx={along - 18} cy="-36" r="4.2" />
        <circle cx={along + 32} cy="-36" r="4.2" />
        <circle cx={along - 18} cy="-36" r="1.4" className="fill-metal-top" />
        <circle cx={along + 32} cy="-36" r="1.4" className="fill-metal-top" />
      </Front>
      <Box along={mast} out={[9, 14]} up={[41, 250]} />
      {numbers(7).map((rung) => (
        <Box key={rung} along={[along + 29, along + 32]} out={[14, 31]} up={[58 + rung * 28, 61 + rung * 28]} />
      ))}
      <Box along={mast} out={[31, 36]} up={[41, 250]} />
      <path className="fill-primary stroke-none" opacity={lit} d={outline([along + 29, 36, 41], [along + 32, 36, 41], [along + 32, 36, up], [along + 29, 36, up])} />
      <Box tone="metal" along={[along + 25, along + 36]} out={[7, 38]} up={[250, 256]} />
      <Box tone="metal" along={[along + 25, along + 36]} out={[7, 38]} up={[up - 6, up + 5]} />
      <Box tone="metal" along={[along - 25, along + 25]} out={[5, 40]} up={[up - 6, up]} />
    </>
  )
}

/** The path a payment has taken so far, laid in blue along the parts that carried it. */
const beltPath = ({ parcel, loaded }: Pose): string => {
  const reached = loaded ? belt.out[0] : Math.max(belt.out[0], parcel.out)
  return outline([dock - 2.5, reached, belt.up[1]], [dock + 2.5, reached, belt.up[1]], [dock + 2.5, belt.out[1] - 4, belt.up[1]], [dock - 2.5, belt.out[1] - 4, belt.up[1]])
}

const railPath = ({ lift, loaded }: Pose): string => {
  const reached = loaded ? lift.along : dock
  return outline([dock, 25.5, rail.up[1]], [reached, 25.5, rail.up[1]], [reached, 20.5, rail.up[1]], [dock, 20.5, rail.up[1]])
}

/** A sorter: one door, a lift on a rail, and a shutter for each provider. Drawn far to near, with every payment in its place. */
export const Sorter = ({ run, ms }: { readonly run: Run; readonly ms: number }) => {
  const pose = poseAt(run, ms)
  const { before } = run
  const leaving = before === undefined ? 0 : before.pose.shown * (1 - pose.shown)
  const cargos = [
    ...(before === undefined || leaving === 0 ? [] : [{ ...before, id: "leaving", opacity: leaving }]),
    { sale: run.sale, pose, id: "coming", opacity: pose.shown }
  ]
  return (
    <svg viewBox="-86 -616 596 678" aria-hidden="true" className="block h-auto w-full **:[vector-effect:non-scaling-stroke]" strokeLinejoin="round">
      <Wall />
      {bays.map(({ kind, index, along, up }) => (
        <Bay key={kind} index={index} open={pose.open[index] ?? 1} standing={standingOf(kind, run, pose)}>
          {cargos.map(({ id, opacity, ...held }) =>
            held.pose.parcel.along === along && held.pose.parcel.up === up ? (
              <g key={id} opacity={opacity}>
                <Parcel {...held} from={-hole.depth} to={0} />
              </g>
            ) : null
          )}
        </Bay>
      ))}
      <Rail />
      {cargos.map(({ id, opacity, ...held }) => (
        <path key={id} className="fill-primary stroke-none" opacity={opacity} d={railPath(held.pose)} />
      ))}
      <Lift {...pose.lift} lit={pose.loaded ? 1 : before?.pose.loaded === true ? leaving : 0} />
      <Belt />
      {cargos.map(({ id, opacity, ...held }) => (
        <g key={id} opacity={opacity}>
          <path className="fill-primary stroke-none" d={beltPath(held.pose)} />
          <Parcel {...held} from={0} to={doorOut.front} />
        </g>
      ))}
      <Door />
      {cargos.map(({ id, opacity, ...held }) => (
        <g key={id} opacity={opacity}>
          <Parcel {...held} from={doorOut.front} to={belt.out[1]} />
        </g>
      ))}
    </svg>
  )
}
