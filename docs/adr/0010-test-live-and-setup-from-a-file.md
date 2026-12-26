# Test and live are separate, and a file can set both up

A developer describes what they sell and which providers they use in `zepay.config.ts`, and `zepay push` makes Zepay match it. Owner, 26 December 2026: "We need to think of a way to setup the product and push", then of the providers: "We can make that Happend with a cli ? It will be more simpler right ?"

**Test and live no longer share anything that moves money.** Products, provider accounts, payments and payouts belong to one of the two, decided by the key or by the console's Test/Live switch. Before this, only payments knew their mode, so a test payment could go to a live provider account and a live one to a sandbox. Zepay refuses live provider keys in test and sandbox keys in live wherever the provider lets it tell them apart. A provider with no sandbox can only be connected in live, because a test must never move real money. Live stays behind the operator's gate (0006).

**Products and prices can have a name the developer chose,** such as `pro` and `monthly`, unique within one mode. The same code then opens `pro.monthly` in test and in live, where the IDs differ.

**The file wins only for what it names.** Push creates and changes what is in the file. A product it once made that is no longer there is turned off, never deleted, and only after a yes. A product made in the console has no name and is left alone; so is a provider the file does not mention. A changed amount makes a new price, so subscribers keep the one they agreed to.

**Provider keys are never in the file.** It holds the names of environment variables. The merchant still does not choose which provider takes a payment (0007): the file lists the providers and the goal.

The comparison runs in the CLI, over the same public API everyone uses. A push that stops halfway is finished by running it again.
