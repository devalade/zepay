import { spawn } from "node:child_process"
import { mkdir, rm } from "node:fs/promises"
import { join } from "node:path"
import { chromium } from "playwright"

const root = join(import.meta.dirname, "..")
const outDir = join(root, ".runs", "screens")
const port = 4180
const base = `http://127.0.0.1:${port}`

const run = (command, args) =>
  new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd: root, stdio: "inherit", env: process.env })
    child.on("exit", (code) => {
      if (code === 0) {
        resolve(undefined)
      } else {
        reject(new Error(`${command} ${args.join(" ")} exited with ${code}`))
      }
    })
    child.on("error", reject)
  })

const waitForServer = async (target = base) => {
  for (let attempt = 0; attempt < 120; attempt += 1) {
    try {
      const response = await fetch(target)
      if (response.ok) {
        return
      }
    } catch {
      // The preview server is still starting.
    }
    await new Promise((resolve) => {
      setTimeout(resolve, 250)
    })
  }
  throw new Error(`The preview server did not answer on ${target}`)
}

const sample = (prefix, n) => `${prefix}_${String(n).padStart(26, "01J00000000000000000000000")}`

// Each page with the words that prove it is drawn.
const pages = [
  { name: "sign-in", path: "/", ready: "Sign in to Zepay." },
  { name: "home", path: "/?mock=1", ready: "Latest payments" },
  { name: "home-new", path: "/?mock=new", ready: "4 steps left." },
  { name: "payments", path: "/payments?mock=1", ready: "Adaeze Okafor" },
  { name: "payment", path: `/payments/${sample("pay", 1)}?mock=1`, ready: "Adaeze Okafor" },
  { name: "products", path: "/products?mock=1", ready: "New product" },
  { name: "product", path: `/products/${sample("prod", 1)}?mock=1`, ready: "Ledger for small shops" },
  { name: "product-new", path: "/products/new?mock=1", ready: "Create product" },
  { name: "subscriptions", path: "/subscriptions?mock=1", ready: "ada.umeh@example.com" },
  { name: "subscription", path: `/subscriptions/${sample("sub", 1)}?mock=1`, ready: "Cancel subscription" },
  { name: "payouts", path: "/payouts?mock=1", ready: "Fatou Diop" },
  { name: "payout-new", path: "/payouts/new?mock=1", ready: "Phone number" },
  { name: "reconciliation", path: "/payouts/reconciliation?mock=1", ready: "Different outcome" },
  { name: "providers", path: "/providers?mock=1", ready: "Paystack" },
  { name: "provider", path: `/providers/${sample("ca", 3)}?mock=1`, ready: "Takes payments" },
  { name: "provider-new", path: "/providers/new?mock=1", ready: "Which provider do you use?" },
  { name: "provider-connect", path: "/providers/new?mock=1&kind=kkiapay", ready: "Check and connect" },
  { name: "routing", path: "/providers/routing?mock=1", ready: "Who gets a payment like this" },
  { name: "keys", path: "/developers?mock=1", ready: "Sell from your own app" },
  { name: "webhooks", path: "/developers/webhooks?mock=1", ready: "Shop server" },
  { name: "webhook", path: `/developers/webhooks/${sample("whk", 1)}?mock=1`, ready: "Signing secret" },
  { name: "errors", path: "/developers/errors?mock=1", ready: "Every error has a code." },
  { name: "settings", path: "/settings?mock=1", ready: "Can never pay" }
]

const viewports = [
  { suffix: "1440x900", width: 1440, height: 900 },
  { suffix: "390x844", width: 390, height: 844 }
]

// Controls that are deliberately not form controls: navigation, calendar cells
// and micro buttons inside another control keep their own smaller geometry.
const heightExempt = [
  ".ds-tab",
  ".sidebar-account",
  ".account-action",
  ".ds-calendar-day",
  ".ds-input-action",
  ".ds-id-copy",
  ".provider-card",
  ".price-choice",
  ".order-toggle",
  ".order-back",
  ".gallery-thumb",
  ".ds-stepper button",
  ".drawer-backdrop",
  ".palette-backdrop",
  "[role='checkbox']",
  "[role='switch']"
]

const measureControls = (exempt) =>
  Array.from(document.querySelectorAll("input, select, button")).flatMap((element) => {    if (exempt.some((selector) => element.matches(selector) || element.closest(selector))) {
      return []
    }
    if (element.tagName === "INPUT" && (element.type === "hidden" || element.type === "checkbox" || element.type === "radio")) {
      return []
    }
    const control =
      element.closest(".ds-control") ??
      element.closest(".ds-money-input") ??
      element.closest(".ds-seg")
    const box = (control !== null && element.tagName !== "BUTTON" ? control : element).getBoundingClientRect()
    if (box.width < 4 || box.height < 4) {
      return []
    }
    const isButton = element.tagName === "BUTTON"
    const compact =
      element.classList.contains("ds-btn-sm") ||
      control?.classList.contains("ds-seg") === true ||
      (control !== null && (control.getAttribute("data-compact") === "true" || control.classList.contains("ds-control-sm")))
    return [{
      kind: isButton ? "button" : element.tagName.toLowerCase(),
      height: Math.round(box.height),
      compact,
      label: element.getAttribute("aria-label") ?? element.textContent?.trim().slice(0, 40) ?? element.getAttribute("name") ?? element.tagName.toLowerCase()
    }]
  })

await rm(outDir, { recursive: true, force: true })
await mkdir(outDir, { recursive: true })

await run("pnpm", ["--filter", "@zepay/console", "build"])

const server = spawn(
  "pnpm",
  ["--filter", "@zepay/console", "exec", "vite", "preview", "--port", String(port), "--strictPort", "--host", "127.0.0.1", "--bypass-lock"],
  { cwd: root, stdio: "pipe", env: process.env }
)
server.stdout?.on("data", (chunk) => process.stdout.write(chunk))
server.stderr?.on("data", (chunk) => process.stderr.write(chunk))

const stopServer = () => {
  if (!server.killed) {
    server.kill("SIGTERM")
  }
}
process.on("exit", stopServer)
process.on("SIGINT", () => {
  stopServer()
  process.exit(1)
})

const shoot = async (page, name) => {
  await page.evaluate(() => document.fonts.ready)
  await page.waitForTimeout(180)
  await page.screenshot({ path: join(outDir, `${name}.png`) })
  process.stdout.write(`saved ${name}.png\n`)
}

try {
  await waitForServer()
  const browser = await chromium.launch({ channel: "chrome" })
  const problems = []
  const measurements = []

  const tabs = 3
  const share = (tab) => pages.filter((_, index) => index % tabs === tab)
  await Promise.all(
    viewports.flatMap((viewport) =>
      Array.from({ length: tabs }, async (_, tab) => {
        const context = await browser.newContext({
          viewport: { width: viewport.width, height: viewport.height },
          deviceScaleFactor: 1
        })
        const page = await context.newPage()
        for (const entry of share(tab)) {
          await page.goto(`${base}${entry.path}`, { waitUntil: "networkidle" })
          await page.getByText(entry.ready, { exact: false }).filter({ visible: true }).first().waitFor()
          const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
          if (overflow > 1) {
            problems.push(`${entry.name} at ${viewport.suffix}: page scrolls horizontally by ${overflow}px`)
          }
          await shoot(page, `${entry.name}-${viewport.suffix}`)
        }
        await context.close()
      })
    )
  )

  await browser.close()

  // The hosted checkout runs on its fixture gateway in the dev server.
  stopServer()
  const checkoutPort = 4197
  const checkoutBase = `http://127.0.0.1:${checkoutPort}`
  const checkout = spawn(
    "pnpm",
    ["--filter", "@zepay/checkout", "exec", "vite", "--port", String(checkoutPort), "--strictPort", "--host", "127.0.0.1", "--bypass-lock"],
    { cwd: root, stdio: "pipe", env: { ...process.env, VITE_CHECKOUT_FIXTURE: "1" } }
  )
  const stopCheckout = () => {
    if (!checkout.killed) {
      checkout.kill("SIGTERM")
    }
  }
  process.on("exit", stopCheckout)

  try {
    await waitForServer(checkoutBase)
    const checkoutBrowser = await chromium.launch({ channel: "chrome" })
    const checkoutPages = [
      {
        name: "payment-page",
        path: "/p/prod_01J00000000000000000000001",
        ready: "Ogunlesi & Sons Trading Company"
      },
      {
        name: "payment-mobile-xof",
        path: "/p/prod_01J00000000000000000000001?currency=XOF",
        ready: "Ogunlesi & Sons Trading Company",
        tab: "Mobile money"
      },
      {
        name: "payment-currency-open",
        path: "/p/prod_01J00000000000000000000001?currency=XOF",
        ready: "Ogunlesi & Sons Trading Company"
      },
      {
        name: "payment-mobile-ngn",
        path: "/p/prod_01J00000000000000000000001?currency=NGN",
        ready: "Ogunlesi & Sons Trading Company",
        tab: "Mobile money"
      },
      { name: "checkout-card", scenario: "card", plan: "none", ready: "Card number" },
      {
        name: "checkout-mobile",
        scenario: "card",
        ready: "Card number",
        tab: "Mobile money"
      },
      { name: "checkout-mobile-wait", scenario: "mobile", ready: "Confirm the payment on your phone" },
      { name: "checkout-paid", scenario: "paid", ready: "Payment received" },
      { name: "checkout-otp", scenario: "otp", ready: "Confirm the payment with your bank" },
      { name: "checkout-one-picture", scenario: "card", plan: "none", pictures: 1, ready: "Card number" },
      { name: "checkout-no-picture", scenario: "card", plan: "none", pictures: 0, ready: "Card number" }
    ]

    await Promise.all(viewports.map(async (viewport) => {
      const context = await checkoutBrowser.newContext({
        viewport: { width: viewport.width, height: viewport.height },
        deviceScaleFactor: 1
      })
      const page = await context.newPage()
      for (const entry of checkoutPages) {
        const query = new URLSearchParams({
          session: "cs_0BJS07ENW3AHRZ6DMV29GQY5CK",
          scenario: entry.scenario ?? "card"
        })
        if (entry.plan !== undefined) {
          query.set("plan", entry.plan)
        }
        if (entry.pictures !== undefined) {
          query.set("pictures", String(entry.pictures))
        }
        await page.goto(`${checkoutBase}${entry.path ?? `/?${query}`}`, { waitUntil: "networkidle" })
        await page.getByText(entry.ready, { exact: false }).first().waitFor({ state: "visible" })
        if (entry.tab !== undefined) {
          await page.getByRole("button", { name: entry.tab }).click()
          await page.getByText("Mobile money provider", { exact: false }).first().waitFor({ state: "visible" })
        }
        await page.evaluate(() => document.fonts.ready)
        await page.waitForTimeout(180)

        const overflow = await page.evaluate(
          () => document.documentElement.scrollWidth - window.innerWidth
        )
        if (overflow > 1) {
          problems.push(`${entry.name} at ${viewport.suffix}: page scrolls horizontally by ${overflow}px`)
        }

        const controls = await page.evaluate(measureControls, heightExempt)
        const wrong = controls.filter((control) => control.height !== (control.compact ? 28 : 36))
        measurements.push(`${entry.name} ${viewport.suffix}: ${controls.length} controls, ${wrong.length} off-standard`)
        for (const control of wrong) {
          problems.push(
            `${entry.name} at ${viewport.suffix}: ${control.kind} “${control.label}” is ${control.height}px (expected ${control.compact ? 28 : 36}px)`
          )
        }

        await shoot(page, `${entry.name}-${viewport.suffix}`)
        await page.screenshot({ path: join(outDir, `${entry.name}-${viewport.suffix}-full.png`), fullPage: true })

        if (entry.name === "payment-currency-open") {
          await page.locator(".order-currency button.ds-trigger").click()
          await page.getByRole("listbox").waitFor({ state: "visible" })
          await page.waitForTimeout(220)
          await shoot(page, `payment-currency-open-${viewport.suffix}`)
          await page.keyboard.press("Escape")
          await page.waitForTimeout(160)
        }

        if (entry.name === "payment-page") {
          if (viewport.width <= 400) {
            const toggle = page.getByRole("button", { name: /^(Details|Hide details)$/ })
            if ((await toggle.getAttribute("aria-expanded")) !== "true") {
              await toggle.click()
            }
            await page.waitForTimeout(220)
            await shoot(page, "payment-details-390x844")
          }
          await page.getByLabel("Email").fill("ada@example.test")
          const consent = page.getByRole("checkbox", { name: /I agree to be charged/ })
          if ((await consent.count()) > 0) {
            await consent.click()
          }
          await page.getByLabel("Card number").fill("4242 4242 4242 4242")
          await page.getByLabel("Expiry (MM/YY)").fill("12/29")
          await page.getByLabel("Security code").fill("123")
          await page.getByLabel("Name on card").fill("Ada Lovelace")
          await page.waitForTimeout(260)
          await shoot(page, `payment-filled-${viewport.suffix}`)
          await page.getByRole("button", { name: /^(Pay|Subscribe)/ }).click()
          await page.getByText("Payment received", { exact: false }).first().waitFor({ state: "visible" })
          await page.waitForTimeout(260)
          await shoot(page, `payment-success-${viewport.suffix}`)
        }

        if (entry.name === "checkout-card") {
          await page.getByLabel("Card number").fill("4242 4242 4242 4242")
          await page.getByLabel("Expiry (MM/YY)").fill("12/29")
          await page.getByLabel("Security code").fill("123")
          await page.getByLabel("Name on card").fill("Ada Lovelace")
          await page.waitForTimeout(180)
          await shoot(page, `checkout-filled-card-${viewport.suffix}`)
        }

        if (entry.name === "checkout-card" && viewport.width <= 400) {
          await page.getByRole("button", { name: "Details" }).click()
          await page.waitForTimeout(220)
          await shoot(page, "checkout-details-390x844")
        }

        if (entry.name === "checkout-card" && viewport.width > 400) {
          await page.getByLabel("Card number").fill("4242 4242 4242 4241")
          await page.getByRole("button", { name: /^(Pay|Subscribe)/ }).click()
          await page.waitForTimeout(220)
          await shoot(page, "state-checkout-invalid-1440x900")
        }
      }
      await context.close()
    }))
    await checkoutBrowser.close()
  } finally {
    stopCheckout()
  }

  process.stdout.write(`\nControl measurements\n${measurements.join("\n")}\n`)
  if (problems.length > 0) {
    process.stderr.write(`\n${problems.join("\n")}\n`)
    process.exitCode = 1
  }
} finally {
  stopServer()
}
