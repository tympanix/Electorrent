import { browser } from "@wdio/globals"

// WebDriver getSize reports unscaled CSS dimensions, while getLocation uses
// viewport coordinates. Keep all visual assertions in the same coordinate space.
export async function visibleBounds(selector: string) {
  const puppeteer = await browser.getPuppeteer()
  const page = (await puppeteer.pages()).find(page => page.url().startsWith("file:") && page.url().endsWith("/index.html"))
  const box = await (await page?.$(selector))?.boundingBox()
  if (!box) throw new Error(`No visible bounds for ${selector}`)
  return box
}

export async function clickVisibleElement(selector: string, button: "left" | "right" = "left", offset = { x: 0, y: 0 }) {
  const puppeteer = await browser.getPuppeteer()
  const page = (await puppeteer.pages()).find(page => page.url().startsWith("file:") && page.url().endsWith("/index.html"))
  if (!page) throw new Error("Electron renderer page not found")
  const element = await page.waitForSelector(selector, { visible: true, timeout: 10_000 })
  if (!element) throw new Error(`No visible element for ${selector}`)
  try {
    await element.scrollIntoView()
    // Use a hit-tested viewport point. ChromeDriver element offsets mix
    // scaled and unscaled dimensions when the app's content size changes.
    const point = await page.waitForFunction((element, offset) => {
      const box = element.getBoundingClientRect()
      const x = box.left + box.width / 2 + offset.x
      const y = box.top + box.height / 2 + offset.y
      return element.contains(document.elementFromPoint(x, y)) && { x, y }
    }, { timeout: 10_000 }, element, offset)
    const { x, y } = await point.jsonValue() as { x: number, y: number }
    await point.dispose()
    await page.mouse.click(x, y, { button })
  } finally {
    await element.dispose()
  }
}

export async function dragVisibleElement(selector: string, x: number, y = 0) {
  const puppeteer = await browser.getPuppeteer()
  const page = (await puppeteer.pages()).find(page => page.url().startsWith("file:") && page.url().endsWith("/index.html"))
  if (!page) throw new Error("Electron renderer page not found")
  const box = await visibleBounds(selector)
  const startX = box.x + box.width / 2
  const startY = box.y + box.height / 2
  await page.mouse.move(startX, startY)
  await page.mouse.down()
  try {
    await page.mouse.move(startX + x, startY + y, { steps: 10 })
  } finally {
    await page.mouse.up()
  }
}
