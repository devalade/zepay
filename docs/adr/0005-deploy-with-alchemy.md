# Deploy with Alchemy to zepay.zecreator.com

Infrastructure is the Effect-based Alchemy v2 stack in `alchemy.run.ts`, deployed to `zepay.zecreator.com` (stage `prod`) and workers.dev (stage `dev`). `apps/api/wrangler.jsonc` remains only as the Worker test config, and a test keeps the two in sync. We chose Alchemy over plain Wrangler, so infrastructure is typed Effect code like the rest of the system.
