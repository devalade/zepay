import type { ConnectorAccountId, RoutingDecision } from "@zepay/domain"
import { ProviderName } from "./provider.tsx"
import type { ProviderAccount } from "./provider.tsx"

export interface WhyProviderProps {
  readonly attempt: { readonly connectorAccountId: ConnectorAccountId; readonly routingDecision?: RoutingDecision }
  readonly providerOf: (id: string) => ProviderAccount
}

/** Why the money went to this provider, and who else was ranked. */
export const WhyProvider = ({ attempt, providerOf }: WhyProviderProps) =>
  attempt.routingDecision === undefined ? null : (
    <details className="group border-b py-2.5 text-[13px]">
      <summary className="cursor-pointer rounded text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50">
        Why {providerOf(attempt.connectorAccountId).name}?
      </summary>
      <p className="mt-2 text-pretty">{attempt.routingDecision.reason}</p>
      <ol className="mt-3 space-y-2">
        {attempt.routingDecision.candidates.map((candidate) => (
          <li key={candidate.connectorAccountId} className="flex items-start justify-between gap-3">
            <span className="min-w-0">
              <ProviderName {...providerOf(candidate.connectorAccountId)} />
              <span className="block pl-7 text-[12px] text-pretty text-small">{candidate.reason}</span>
            </span>
            <span className="tnum shrink-0">{Math.round(candidate.score * 100)}%</span>
          </li>
        ))}
      </ol>
    </details>
  )
