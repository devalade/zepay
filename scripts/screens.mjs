import { spawn } from "node:child_process"
import { mkdir, rm, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { chromium } from "playwright"

const root = join(import.meta.dirname, "..")
const outDir = join(root, ".runs", "screens")
const port = 4180
const base = `http://127.0.0.1:${port}`

const paymentId = "pay_01J00000000000000000000001"

// Two distinct one-pixel pictures, so the uploader screenshots show real
// thumbnails without a fixture server.
const pictureFiles = async (dir) => {
  await mkdir(join(dir, "pictures"), { recursive: true })
  const red = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="
  const green = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="
  const files = [
    join(dir, "pictures", "red.png"),
    join(dir, "pictures", "green.png")
  ]
  await writeFile(files[0], Buffer.from(red, "base64"))
  await writeFile(files[1], Buffer.from(green, "base64"))
  return files
}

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

const pages = [
  { name: "signin", path: "/", ready: "Welcome back." },
  { name: "overview", path: "/?mock=1", ready: "Captured · last 30 days" },
  { name: "products", path: "/products?mock=1", ready: "New product" },
  { name: "product", path: "/products/prod_01J00000000000000000000001?mock=1", ready: "Pictures" },
  { name: "product-new", path: "/products/new?mock=1", ready: "New product" },
  { name: "payments", path: "/payments?mock=1", ready: "Succeeded" },
  { name: "payments-recovering", path: "/payments?mock=1&group=recovering", ready: "Order 0992" },
  { name: "payments-in-review", path: "/payments?mock=1&group=in_review", ready: "Order 0994" },
  { name: "payment-detail", path: `/payments/${paymentId}?mock=1`, ready: "Attempt timeline" },
  {
    name: "payment-recovering",
    path: "/payments/pay_01J00000000000000000000018?mock=1",
    ready: "Recovery"
  },
  {
    name: "payment-review",
    path: "/payments/pay_01J00000000000000000000020?mock=1",
    ready: "Fraud check"
  },
  { name: "routing", path: "/routing?mock=1", ready: "Optimize for" },
  { name: "providers", path: "/connectors?mock=1", ready: "Connected" },
  { name: "subscriptions", path: "/subscriptions?mock=1", ready: "Subscriber" },
  {
    name: "subscription-detail",
    path: "/subscriptions/sub_01J00000000000000000000001?mock=1",
    ready: "Billing periods"
  },
  { name: "refunds", path: "/refunds?mock=1", ready: "Succeeded" },
  { name: "payouts", path: "/payouts?mock=1", ready: "Succeeded" },
  { name: "reconciliation", path: "/reconciliation?mock=1", ready: "Sandbox simulator" },
  { name: "webhooks", path: "/webhooks?mock=1", ready: "Endpoints" },
  { name: "errors", path: "/errors?mock=1", ready: "Every class" },
  { name: "keys", path: "/keys?mock=1", ready: "New test key" },
  { name: "settings", path: "/settings?mock=1", ready: "Fraud rules" },
  { name: "design-system", path: "/design-system?mock=1", ready: "Every control, every state" }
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

const measureTableRows = () =>
  Array.from(document.querySelectorAll(".ds-table tbody tr")).map((row) => {
    const stack = row.querySelector(".ds-cell-stack")
    const cell = stack === null ? null : stack.closest("td")
    const rowBox = row.getBoundingClientRect()
    const measured = {
      stacked: stack !== null,
      compact: row.closest(".ds-table-sm") !== null,
      height: rowBox.height,
      fits: true
    }
    if (stack === null || cell === null) {
      return measured
    }
    const stackBox = stack.getBoundingClientRect()
    const cellBox = cell.getBoundingClientRect()
    const chip = stack.querySelector(".ds-id")
    const chipBox = chip === null ? null : chip.getBoundingClientRect()
    return {
      ...measured,
      fits:
        stackBox.top >= cellBox.top - 0.5 &&
        stackBox.bottom <= cellBox.bottom + 0.5 &&
        (chipBox === null ||
          (chipBox.top >= stackBox.top - 0.5 &&
            chipBox.bottom <= stackBox.bottom + 0.5 &&
            chipBox.height >= 23.5))
    }
  })

await rm(outDir, { recursive: true, force: true })
await mkdir(outDir, { recursive: true })

await run("pnpm", ["--filter", "@zepay/dashboard", "build"])

const server = spawn(
  "pnpm",
  ["--filter", "@zepay/dashboard", "exec", "vite", "preview", "--port", String(port), "--strictPort", "--host", "127.0.0.1"],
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
  const browser = await chromium.launch()
  const problems = []
  const measurements = []

  for (const viewport of viewports) {
    const context = await browser.newContext({
      viewport: { width: viewport.width, height: viewport.height },
      deviceScaleFactor: 1,
      permissions: ["clipboard-read", "clipboard-write"]
    })
    const page = await context.newPage()

    for (const entry of pages) {
      await page.goto(`${base}${entry.path}`, { waitUntil: "networkidle" })
      await page.getByText(entry.ready, { exact: false }).first().waitFor({ state: "visible" })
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

      const rows = await page.evaluate(measureTableRows)
      const twoLine = rows.filter((row) => row.stacked)
      measurements.push(`${entry.name} ${viewport.suffix}: ${rows.length} table rows, ${twoLine.length} two-line`)
      if (viewport.width > 400) {
        for (const row of rows) {
          const expected = row.stacked ? 56 : row.compact ? 36 : 44
          if (Math.abs(row.height - expected) > 1) {
            problems.push(
              `${entry.name} at ${viewport.suffix}: ${row.stacked ? "two-line" : "single-line"} row is ${Math.round(row.height)}px (expected ${expected}px)`
            )
          }
          if (!row.fits) {
            problems.push(`${entry.name} at ${viewport.suffix}: stacked cell content is clipped or the IdChip overflows its row`)
          }
        }
      }

      await shoot(page, `${entry.name}-${viewport.suffix}`)
      await page.screenshot({ path: join(outDir, `${entry.name}-${viewport.suffix}-full.png`), fullPage: true })

      if (entry.name === "payments") {
        await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight))
        await page.waitForTimeout(700)
        await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight))
        await page.waitForTimeout(500)
        await shoot(page, `payments-more-${viewport.suffix}`)
        await page.evaluate(() => window.scrollTo(0, 0))
        await page.waitForTimeout(180)
      }

      if (entry.name === "product") {
        await page
          .locator("input[name='product-pictures']")
          .setInputFiles(await pictureFiles(outDir))
        await page.getByText("2 of 4").first().waitFor({ state: "visible" })
        await page.waitForTimeout(320)
        await shoot(page, `product-pictures-${viewport.suffix}`)
      }

      if (entry.name === "routing") {
        await page.getByRole("button", { name: "Edit", exact: true }).click()
        await page
          .getByText("Choose what routing weighs when it ranks eligible accounts.", { exact: false })
          .first()
          .waitFor({ state: "visible" })
        await page.waitForTimeout(260)
        await shoot(page, `routing-sheet-${viewport.suffix}`)
        await page.keyboard.press("Escape")
        await page.waitForTimeout(180)
        await page.locator(".routing-selectors button.ds-trigger").nth(1).click()
        await page.getByRole("listbox").waitFor({ state: "visible" })
        await page.waitForTimeout(220)
        await shoot(page, `routing-country-open-${viewport.suffix}`)
        await page.keyboard.press("Escape")
        await page.waitForTimeout(180)
      }

      if (entry.name === "webhooks") {
        await page.locator(".ds-table tbody tr").first().click()
        await page.getByRole("tab", { name: "Settings" }).click()
        await page.getByText("Signing secret", { exact: false }).first().waitFor({ state: "visible" })
        await page.waitForTimeout(280)
        await shoot(page, `webhooks-settings-${viewport.suffix}`)
        await page.keyboard.press("Escape")
        await page.waitForTimeout(180)
      }

      if (entry.name === "reconciliation") {
        await page.getByRole("button", { name: /^View status differs for/ }).first().click()
        await page.waitForTimeout(260)
        await shoot(page, `reconciliation-sheet-${viewport.suffix}`)
        await page.keyboard.press("Escape")
        await page.waitForTimeout(180)
      }

      if (entry.name === "payouts") {
        await page.locator(".payouts-table tbody tr").first().click()
        await page.getByText("Attempts", { exact: false }).first().waitFor({ state: "visible" })
        await page.waitForTimeout(260)
        await shoot(page, `payouts-detail-${viewport.suffix}`)
        await page.keyboard.press("Escape")
        await page.waitForTimeout(220)
        await page.getByRole("button", { name: "Send payout" }).first().click()
        await page.getByText("Recipient name", { exact: false }).first().waitFor({ state: "visible" })
        await page.waitForTimeout(260)
        await shoot(page, `payouts-send-${viewport.suffix}`)
        await page.keyboard.press("Escape")
        await page.waitForTimeout(180)
      }

      if (entry.name === "providers") {
        await page.getByRole("button", { name: "Stripe, Connected" }).click()
        await page.getByText("Stripe · NG cards", { exact: false }).first().waitFor({ state: "visible" })
        await page.waitForTimeout(260)
        await shoot(page, `providers-stripe-${viewport.suffix}`)
        await page.keyboard.press("Escape")
        await page.waitForTimeout(220)
        await page.getByRole("button", { name: "Adyen, Not connected" }).click()
        await page.getByText("Merchant account", { exact: false }).first().waitFor({ state: "visible" })
        await page.waitForTimeout(260)
        await shoot(page, `providers-not-connected-${viewport.suffix}`)
        await page.keyboard.press("Escape")
        await page.waitForTimeout(180)
      }

      if (entry.name === "keys") {
        await page.getByRole("button", { name: "New test key" }).click()
        await page.waitForTimeout(260)
        await shoot(page, `keys-new-sheet-${viewport.suffix}`)
        await page.getByRole("button", { name: "Create key" }).click()
        await page.waitForTimeout(360)
        await shoot(page, `keys-revealed-sheet-${viewport.suffix}`)
        await page.getByRole("button", { name: "Done" }).click()
        await page.waitForTimeout(220)
      }

      if (entry.name === "settings") {
        await page.getByRole("button", { name: "Edit fraud rules" }).click()
        await page.getByText("Blocked emails", { exact: false }).first().waitFor({ state: "visible" })
        await page.waitForTimeout(260)
        await shoot(page, `settings-sheet-${viewport.suffix}`)
        await page.keyboard.press("Escape")
        await page.waitForTimeout(200)
      }

      if (entry.name === "signin") {
        await page.getByRole("button", { name: "Use a secret key instead" }).click()
        await page.waitForTimeout(220)
        await shoot(page, `signin-key-${viewport.suffix}`)
        await page.getByRole("button", { name: "Use an email link instead" }).click()
        await page.waitForTimeout(160)
      }

      if (entry.name === "overview") {
        await page.getByRole("button", { name: "Search" }).first().click()
        await page.waitForTimeout(320)
        await page.keyboard.type("ord")
        await page.waitForTimeout(520)
        await shoot(page, `palette-results-${viewport.suffix}`)
        await page.keyboard.press("Meta+A")
        await page.keyboard.press("Backspace")
        await page.waitForTimeout(280)
        await shoot(page, `palette-pages-${viewport.suffix}`)
        await page.keyboard.press("Escape")
        await page.waitForTimeout(200)
      }

      if (entry.name === "overview" && viewport.width > 400) {
        await page.locator(".sidebar-account").click()
        await page.waitForTimeout(260)
        await shoot(page, `account-${viewport.suffix}`)
        await page.keyboard.press("Escape")
        await page.waitForTimeout(180)
      }

      if (entry.name === "overview" && viewport.width <= 400) {
        await page.getByRole("button", { name: "Open menu" }).click()
        await page.waitForTimeout(220)
        await shoot(page, `menu-${viewport.suffix}`)
        await page.locator(".sidebar-account").click()
        await page.waitForTimeout(260)
        await shoot(page, `account-sheet-${viewport.suffix}`)
        await page.keyboard.press("Escape")
        await page.waitForTimeout(180)
        await page.locator(".drawer-backdrop").click({ force: true })
        await page.waitForTimeout(220)
      }

      if (entry.name === "payments" && viewport.width <= 400) {
        await page.getByRole("button", { name: "Filters" }).click()
        await page.waitForTimeout(220)
        await shoot(page, `payments-filters-${viewport.suffix}`)
      }
    }

    if (viewport.width > 400) {
      await page.goto(`${base}/design-system?mock=1`, { waitUntil: "networkidle" })
      await page.getByText("Every control, every state", { exact: false }).first().waitFor()

      const selectTrigger = page.locator("button.ds-trigger").first()
      await selectTrigger.scrollIntoViewIfNeeded()
      await selectTrigger.click()
      await page.waitForTimeout(220)
      await shoot(page, "state-select-open-1440x900")
      await page.keyboard.press("Escape")

      const focused = page.locator("input[name='demo-name']").first()
      await focused.scrollIntoViewIfNeeded()
      await focused.focus()
      await shoot(page, "state-input-focus-1440x900")

      const invalid = page.locator(".ds-error").first()
      await invalid.scrollIntoViewIfNeeded()
      await shoot(page, "state-invalid-1440x900")

      const range = page.locator(".ds-date-field button.ds-trigger").first()
      const rangeTrigger = (await range.count()) > 0 ? range : page.locator("button.ds-trigger").nth(1)
      await rangeTrigger.scrollIntoViewIfNeeded()
      await rangeTrigger.click()
      await page.waitForTimeout(240)
      await shoot(page, "state-datepicker-open-1440x900")
      await page.keyboard.press("Escape")

      const chip = page.locator(".ds-id").first()
      await chip.scrollIntoViewIfNeeded()
      await chip.hover()
      await page.waitForTimeout(220)
      await shoot(page, "state-idchip-tooltip-1440x900")

      await page.locator(".ds-id-copy").first().click()
      await page.waitForTimeout(160)
      await shoot(page, "state-idcopied-1440x900")
    }

    await context.close()
  }

  await browser.close()

  // The hosted checkout runs on its fixture gateway in the dev server.
  stopServer()
  const checkoutPort = 4197
  const checkoutBase = `http://127.0.0.1:${checkoutPort}`
  const checkout = spawn(
    "pnpm",
    ["--filter", "@zepay/checkout", "exec", "vite", "--port", String(checkoutPort), "--strictPort", "--host", "127.0.0.1"],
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
    const checkoutBrowser = await chromium.launch()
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

    for (const viewport of viewports) {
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
    }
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
