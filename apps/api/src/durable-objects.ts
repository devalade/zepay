import { DurableObject } from "cloudflare:workers"

export class PaymentDO extends DurableObject<Env> {}

export class RouterStatsDO extends DurableObject<Env> {}

export class VaultDO extends DurableObject<Env> {}
