import { definitions } from "@zepay/connectors"
import { BrandMark } from "@zepay/kit/parts/marks"
import { buttonVariants } from "@zepay/kit/ui/button"
import { cn } from "cn"
import type { ReactNode } from "react"
import { Code } from "#parts/code.tsx"
import type { CodeLanguage } from "#domain/highlight.ts"
import { Mark } from "#parts/mark.tsx"
import type { PartId } from "./parts.tsx"
import checkout from "./pictures/checkout.webp"
import payment from "./pictures/payment.webp"
import paymentPhone from "./pictures/payment-phone.webp"
import phone from "./pictures/phone.webp"
import sell from "./shown/sell.ts?raw"
import file from "./shown/zepay.config.ts?raw"

/** Where a living part of the page goes: the build draws it here, and the browser brings it to life. */
const Living = ({ part, className }: { readonly part: PartId; readonly className?: string }) => (
  <div id={part} className={className}>
    {part}
  </div>
)

const providers = definitions.filter(({ kind }) => kind !== "simulator")

const textLink = "font-medium text-primary underline-offset-4 outline-none hover:underline focus-visible:rounded focus-visible:ring-3 focus-visible:ring-ring/50"
const barLink = "rounded-lg px-2.5 py-1.5 text-[14px] outline-none hover:bg-foreground/4 focus-visible:ring-3 focus-visible:ring-ring/50"

const Say = ({ lead, rest, className }: { readonly lead: string; readonly rest: string; readonly className?: string }) => (
  <h2 className={cn("font-display text-[30px] leading-[1.1] font-medium tracking-[-0.03em] text-balance md:text-[44px]", className)}>
    <span className="block">{lead}</span>
    <span className="block text-faint">{rest}</span>
  </h2>
)

const Hero = () => (
  <div className="md:grid md:min-h-dvh md:grid-cols-2 md:p-2">
    <div className="flex flex-col px-5 pt-5 pb-10 md:px-8 md:pt-6 md:pb-10 lg:pl-12">
      <header className="flex items-center justify-between">
        <span className="flex items-center gap-2.5 font-display text-[18px] font-semibold tracking-[-0.02em]">
          <Mark />
          Zepay
        </span>
        <nav aria-label="Main" className="-mr-2.5 flex items-center">
          <a href="https://github.com/devalade/zepay" className={barLink}>
            GitHub
          </a>
          <a href="/login" className={barLink}>
            Sign in
          </a>
        </nav>
      </header>
      <div className="mt-16 md:my-auto md:py-14">
        <h1 className="font-display text-[44px] leading-[1.02] font-medium tracking-[-0.045em] text-balance lg:text-[52px] xl:text-[64px]">
          <span className="block text-faint">A provider goes down.</span>
          <span className="block">Your sale doesn’t.</span>
        </h1>
        <p className="mt-6 max-w-[44ch] text-[17px] leading-relaxed text-pretty text-muted-foreground">
          Zepay sits in front of the payment providers you already use. When one stops answering, the next one takes the payment. Made for solo sellers and small teams.
        </p>
        <div className="mt-8 flex flex-wrap items-center gap-x-5 gap-y-3">
          <a href="/login" className={buttonVariants({ className: "px-5" })}>
            Start with a test payment
          </a>
          <a href="/demo" className={textLink}>
            Look around the demo
          </a>
        </div>
      </div>
    </div>
    <section aria-label="Try it: a payment of XOF 5,000" className="rounded-t-2xl bg-background px-5 pt-9 pb-10 shadow-sheet md:flex md:flex-col md:justify-center md:rounded-2xl md:px-7 lg:px-12">
      <Living part="rehearsal" className="w-full md:mx-auto md:max-w-[520px]" />
    </section>
  </div>
)

const Routes = () => (
  <section className="px-2 pt-16 md:pt-28">
    <div className="overflow-hidden rounded-2xl bg-background px-3 pt-10 shadow-sheet md:px-12 md:pt-20 lg:grid lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:grid-rows-[auto_1fr] lg:gap-x-10">
      <div className="px-2 md:px-0">
        <Say lead="One way in." rest="Zepay picks who takes it." />
        <p className="mt-5 max-w-[42ch] text-[16px] leading-relaxed text-pretty text-muted-foreground">
          Not every provider can take every payment. Zepay leaves out the ones that can’t, then picks one that has been approving payments like it for you. There are no rules to write.
        </p>
      </div>
      <Living part="routing" className="contents" />
    </div>
  </section>
)

const Accounts = () => (
  <section className="px-5 py-20 md:px-10 md:py-32 lg:px-14">
    <div className="grid gap-x-16 gap-y-10 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
      <div>
        <Say lead="Keep your accounts." rest="Paste their keys." />
        <p className="mt-5 max-w-[42ch] text-[16px] leading-relaxed text-pretty text-muted-foreground">
          Every provider is another integration and another dashboard. Zepay makes them one. The money still goes straight from them to you. Zepay never holds it.
        </p>
      </div>
      <ul aria-label="Providers" className="flex flex-wrap content-start gap-x-7 gap-y-4 font-display text-[24px] font-medium tracking-[-0.025em] md:gap-x-10 md:gap-y-6 md:text-[34px]">
        {providers.map(({ kind, label, logo }) => (
          <li key={kind} className="flex items-center gap-2.5 md:gap-3.5">
            <BrandMark brand={logo} name={label} className="size-7 rounded-[7px] md:size-10 md:rounded-[10px]" />
            {label}
          </li>
        ))}
      </ul>
    </div>
  </section>
)

const PaymentPage = () => (
  <section className="px-2">
    <div className="overflow-hidden rounded-2xl bg-background px-3 pt-10 shadow-sheet md:px-12 md:pt-20">
      <div className="grid gap-x-16 gap-y-5 px-2 md:grid-cols-2 md:items-end md:px-0">
        <Say lead="Share a link." rest="Get paid." />
        <p className="max-w-[48ch] text-[16px] leading-relaxed text-pretty text-muted-foreground">
          Add a product and its price. Shoppers pay by card, mobile money or bank, and see the price in their own currency. No code, no website.
        </p>
      </div>
      <div className="relative mt-10 md:mt-16">
        <img
          src={checkout}
          width={2000}
          height={1250}
          loading="lazy"
          decoding="async"
          alt="A payment page: a sewing pattern club at XOF 5,000 every month, with card, mobile money and bank"
          className="hidden w-full rounded-t-2xl shadow-sheet md:block md:w-[86%]"
        />
        <img
          src={phone}
          width={600}
          height={1298}
          loading="lazy"
          decoding="async"
          alt="The same page on a phone, paying with MTN mobile money"
          className="mx-auto -mb-16 w-[78%] rounded-[28px] border-[6px] border-foreground md:absolute md:right-0 md:bottom-0 md:mb-[-9%] md:w-[25%]"
        />
      </div>
    </div>
  </section>
)

const Step = ({ title, text, children }: { readonly title: string; readonly text: ReactNode; readonly children: ReactNode }) => (
  <li className="grid grid-cols-[minmax(0,1fr)] gap-x-16 gap-y-4 border-t py-8 md:py-10 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
    <div>
      <h3 className="font-display text-[20px] font-medium tracking-[-0.02em]">{title}</h3>
      <p className="mt-2 max-w-[42ch] text-[15px] leading-relaxed text-pretty text-muted-foreground">{text}</p>
    </div>
    {children}
  </li>
)

const Shown = ({ code, language, label }: { readonly code: string; readonly language: CodeLanguage; readonly label: string }) => (
  <pre tabIndex={0} role="group" aria-label={label} className="self-start overflow-x-auto rounded-xl bg-background px-5 py-5 font-mono text-[12.5px] leading-[1.7] shadow-sheet outline-none focus-visible:ring-3 focus-visible:ring-ring/50 md:px-6 md:text-[13.5px]">
    <Code code={code.trim()} language={language} />
  </pre>
)

const [checkoutCall, accessCall] = sell.replace("export const { url }", "const { url }").split("\n\nconst access")

const Developers = () => (
  <section className="px-5 pt-20 pb-12 md:px-10 md:pt-32 md:pb-20 lg:px-14">
    <Say lead="Building an app?" rest="Say what you sell in one file." />
    <ol className="mt-10 md:mt-16">
      <Step title="Write the file" text="Your providers and prices live with your code. The file names your keys and never holds them.">
        <Shown label="zepay.config.ts" language="javascript" code={file} />
      </Step>
      <Step title="Install and push" text="You see what will change before it does. Test first, then live, from the same file.">
        <Shown label="The install and push commands" language="shell" code={"npm install https://zepay.zecreator.com/sdk.tgz\nnpx zepay push"} />
      </Step>
      <Step title="Sell it" text="One call gives you a link to send your user to. Your editor completes the names from your file.">
        <Shown label="The checkout call" language="javascript" code={checkoutCall ?? sell} />
      </Step>
      <Step title="Know who paid" text="Ask with your own user ID. There are no payment records for you to store.">
        <Shown label="The access call" language="javascript" code={`const access${accessCall ?? ""}`} />
      </Step>
    </ol>
  </section>
)

const Trace = () => (
  <section className="px-2">
    <div className="overflow-hidden rounded-t-2xl border border-b-0 bg-background mask-b-from-55% mask-b-to-100% px-3 pt-10 md:px-12 md:pt-20">
      <div className="grid gap-x-16 gap-y-5 px-2 md:grid-cols-2 md:items-end md:px-0">
        <Say lead="See every step." rest="Even the ones that failed." />
        <p className="max-w-[48ch] text-[16px] leading-relaxed text-pretty text-muted-foreground">
          Open a payment to see who was asked, what they answered and what you keep after fees. Refund it from the same place.
        </p>
      </div>
      <picture>
        <source media="(min-width: 768px)" srcSet={payment} width={3320} height={1850} />
        <img
          src={paymentPhone}
          width={1170}
          height={2100}
          loading="lazy"
          decoding="async"
          alt="A payment opened in Zepay: the first provider did not answer, the second one took the money"
          className="mt-10 h-auto w-full rounded-t-2xl border border-b-0 md:mt-16"
        />
      </picture>
    </div>
  </section>
)

const answers: ReadonlyArray<readonly [question: string, answer: string]> = [
  ["Do I need a provider first?", "Not to try it. A built-in test provider is ready when you sign in. To take real money you need an account with at least one provider, and two for one to cover the other."],
  ["When can I take real money?", "You sign up in test mode. Zepay turns live payments on for you when you are ready to sell."],
  ["Can a shopper be charged twice?", "Zepay asks the next provider only when that is safe. When a bank says no, it stops there."],
  ["Do mobile money subscriptions renew?", "Cards renew by themselves. Mobile money and bank subscribers get a link to pay, and seven more days if they miss it."],
  ["Does Zepay handle my taxes?", "No. You are the seller, and your providers pay you directly."]
]

const Answers = () => (
  <section className="px-5 py-20 md:px-10 md:py-32 lg:px-14">
    <div className="grid gap-x-16 gap-y-10 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
      <Say lead="Before you start." rest="The plain answers." />
      <dl>
        {answers.map(([question, answer]) => (
          <div key={question} className="border-t py-6 first:border-t-0 first:pt-0 md:first:pt-2">
            <dt className="text-[17px] font-medium">{question}</dt>
            <dd className="mt-1.5 max-w-[62ch] text-[15px] leading-relaxed text-pretty text-muted-foreground">{answer}</dd>
          </div>
        ))}
      </dl>
    </div>
  </section>
)

const Close = () => (
  <footer className="px-2 pb-2">
    <div className="rounded-2xl bg-background px-5 pt-14 pb-6 shadow-sheet md:px-12 md:pt-24 md:pb-8">
      <h2 className="font-display text-[38px] leading-[1.02] font-medium tracking-[-0.04em] text-balance md:text-[64px]">
        <span className="block">Make a test payment.</span>
        <span className="block text-faint">All it takes is an email.</span>
      </h2>
      <a href="/login" className={buttonVariants({ className: "mt-8 px-5" })}>
        Start
      </a>
      <div className="mt-16 flex flex-wrap items-center justify-between gap-4 text-[13px] text-muted-foreground md:mt-28">
        <p className="flex items-center gap-2">
          <Mark className="size-4" />
          <span>
            Zepay is built by{" "}
            <a href="https://github.com/devalade" rel="author" className="rounded font-medium text-foreground underline-offset-4 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50">
              @devalade
            </a>
          </span>
        </p>
        <a href="/docs/errors" className="rounded outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50">
          Error codes
        </a>
      </div>
    </div>
  </footer>
)

export const Landing = () => (
  <>
    <main className="mx-auto max-w-[1680px]">
      <Hero />
      <Routes />
      <Accounts />
      <PaymentPage />
      <Developers />
      <Trace />
      <Answers />
    </main>
    <div className="mx-auto max-w-[1680px]">
      <Close />
    </div>
  </>
)
