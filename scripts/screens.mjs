import { spawn } from "node:child_process"
import { mkdir, rm } from "node:fs/promises"
import { join } from "node:path"
import { chromium } from "playwright"

const root = join(import.meta.dirname, "..")
const outDir = join(root, ".runs", "screens")
const port = 4180
const base = `http://127.0.0.1:${port}`

const paymentId = "pay_01J00000000000000000000001"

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

const waitForServer = async () => {
  for (let attempt = 0; attempt < 120; attempt += 1) {
    try {
      const response = await fetch(base)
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
  throw new Error(`The preview server did not answer on ${base}`)
}

const pages = [
  {
    name: "signin",
    path: "/",
    ready: "Welcome back."
  },
  {
    name: "overview",
    path: "/?mock=1",
    ready: "Captured volume"
  },
  {
    name: "payments",
    path: "/payments?mock=1",
    ready: "on this page"
  },
  {
    name: "payment-detail",
    path: `/payments/${paymentId}?mock=1`,
    ready: "Attempt timeline"
  },
  {
    name: "routing",
    path: "/routing?mock=1",
    ready: "Rules ("
  },
  {
    name: "providers",
    path: "/connectors?mock=1",
    ready: "4 accounts"
  },
  {
    name: "refunds",
    path: "/refunds?mock=1",
    ready: "2 refunds"
  },
  {
    name: "webhooks",
    path: "/webhooks?mock=1",
    ready: "2 endpoints"
  },
  {
    name: "errors",
    path: "/errors?mock=1",
    ready: "HTTP"
  },
  {
    name: "keys",
    path: "/keys?mock=1",
    ready: "Connection"
  },
  {
    name: "settings",
    path: "/settings?mock=1",
    ready: "Session"
  }
]

const viewports = [
  { suffix: "1440x900", width: 1440, height: 900 },
  { suffix: "390x844", width: 390, height: 844 }
]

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

try {
  await waitForServer()
  const browser = await chromium.launch()
  const problems = []

  for (const viewport of viewports) {
    const context = await browser.newContext({
      viewport: { width: viewport.width, height: viewport.height },
      deviceScaleFactor: 1
    })
    const page = await context.newPage()

    for (const entry of pages) {
      await page.goto(`${base}${entry.path}`, { waitUntil: "networkidle" })
      await page.getByText(entry.ready, { exact: false }).first().waitFor({ state: "visible" })
      await page.evaluate(() => document.fonts.ready)
      await page.waitForTimeout(250)

      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth
      )
      if (overflow > 1) {
        problems.push(`${entry.name} at ${viewport.suffix}: page scrolls horizontally by ${overflow}px`)
      }

      const smallTargets = await page.evaluate(() => {
        const controls = Array.from(document.querySelectorAll("a, button, input, select"))
        return controls
          .filter((element) => {
            const box = element.getBoundingClientRect()
            const style = window.getComputedStyle(element)
            const inputType = element.getAttribute("type")
            if (
              element.tagName === "INPUT" &&
              (inputType === "checkbox" || inputType === "radio")
            ) {
              const label = element.closest("label")
              if (label !== null && label.getBoundingClientRect().height >= 44) {
                return false
              }
            }
            return (
              box.width > 0 &&
              box.height > 0 &&
              box.right > 0 &&
              box.left < window.innerWidth &&
              style.visibility !== "hidden" &&
              style.display !== "none" &&
              (box.width < 44 || box.height < 44)
            )
          })
          .slice(0, 8)
          .map((element) => {
            const box = element.getBoundingClientRect()
            const label =
              element.getAttribute("aria-label") ??
              element.textContent?.trim().slice(0, 32) ??
              element.tagName
            return `${label} (${Math.round(box.width)}x${Math.round(box.height)})`
          })
      })

      const file = join(outDir, `${entry.name}-${viewport.suffix}.png`)
      await page.screenshot({ path: file })
      await page.screenshot({ path: join(outDir, `${entry.name}-${viewport.suffix}-full.png`), fullPage: true })
      process.stdout.write(`saved ${file}\n`)

      if (entry.name === "overview" && viewport.width <= 400) {
        await page.getByRole("button", { name: "Open menu" }).click()
        await page.waitForTimeout(250)
        await page.screenshot({ path: join(outDir, `menu-${viewport.suffix}.png`) })
        await page.locator(".drawer-backdrop").click({ force: true })
        await page.waitForTimeout(250)
      }
      if (smallTargets.length > 0 && viewport.width <= 400) {
        process.stdout.write(`  small targets at ${viewport.suffix}: ${smallTargets.join(", ")}\n`)
      }
    }

    await context.close()
  }

  await browser.close()
  if (problems.length > 0) {
    process.stderr.write(`${problems.join("\n")}\n`)
    process.exitCode = 1
  }
} finally {
  stopServer()
}
