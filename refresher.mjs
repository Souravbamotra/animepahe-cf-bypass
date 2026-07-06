import { chromium } from "playwright-core";
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const CACHE_DIR = path.resolve("./cache");
const CF_COOKIE_FILE = path.join(CACHE_DIR, "pahe_cf_cookies.json");
const PROFILE_DIR = path.join(CACHE_DIR, "chrome-profile");
const CDP_PORT = 9239; // Non-standard port to avoid conflicts
const TARGET_URL = "https://animepahe.pw";

// Locate Google Chrome executable based on OS candidate paths
function findChrome() {
  if (process.platform === "win32") {
    const candidates = [
      "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
      path.join(process.env.LOCALAPPDATA || "", "Google\\Chrome\\Application\\chrome.exe"),
      "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe"
    ];
    return candidates.find(p => fs.existsSync(p)) || null;
  } else if (process.platform === "darwin") {
    const path = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
    return fs.existsSync(path) ? path : null;
  } else {
    // Linux search
    const candidates = ["/usr/bin/google-chrome", "/usr/bin/chrome"];
    return candidates.find(p => fs.existsSync(p)) || null;
  }
}

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

async function waitForCDP(port, timeoutMs = 15_000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/version`);
      if (res.ok) return true;
    } catch (_) {}
    await sleep(500);
  }
  return false;
}

async function main() {
  console.log("=== AnimePahe Cloudflare Cookie Refresher ===");
  
  if (!fs.existsSync(CACHE_DIR)) {
    fs.mkdirSync(CACHE_DIR, { recursive: true });
  }

  const chromePath = findChrome();
  if (!chromePath) {
    console.error("❌ Google Chrome could not be located. Please install it on your system.");
    process.exit(1);
  }

  console.log(`► Found Chrome: ${chromePath}`);
  console.log(`► Profile Path: ${PROFILE_DIR}`);

  // Launch Chrome headfully without Playwright automation flags (avoids detection)
  console.log("[1] Spawning headful Chrome process...");
  const chromeProc = spawn(chromePath, [
    `--remote-debugging-port=${CDP_PORT}`,
    `--user-data-dir=${PROFILE_DIR}`,
    "--no-first-run",
    "--no-default-browser-check",
    "--window-size=1280,800"
  ], { detached: false, stdio: "ignore" });

  chromeProc.on("error", (err) => {
    console.error("❌ Failed to spawn Chrome process:", err.message);
    process.exit(1);
  });

  const ready = await waitForCDP(CDP_PORT);
  if (!ready) {
    console.error("❌ Chrome DevTools did not become available.");
    chromeProc.kill();
    process.exit(1);
  }
  console.log("   ✅ Chrome debugger listening.");

  // Connect Playwright to the spawned Chrome instance
  console.log("[2] Connecting Playwright via CDP...");
  const browser = await chromium.connectOverCDP(`http://127.0.0.1:${CDP_PORT}`);
  const context = browser.contexts()[0] || (await browser.newContext());
  const page = (context.pages()[0]) || (await context.newPage());

  // Capture User-Agent early on about:blank
  const userAgent = await page.evaluate(() => navigator.userAgent).catch(() => null);
  console.log(`► Resolved browser User-Agent: ${userAgent}`);

  // Navigate to AnimePahe
  console.log("[3] Navigating to AnimePahe... Please complete the Cloudflare challenge if prompted.");
  await page.goto(TARGET_URL, { waitUntil: "commit" });

  // Poll page title to check if challenge solved
  let solved = false;
  const deadline = Date.now() + 120_000; // 2 minutes window to solve
  while (Date.now() < deadline) {
    const title = await page.title().catch(() => "");
    if (title && !title.includes("Just a moment") && !title.includes("Attention Required")) {
      console.log(`   ✅ Challenge cleared! Page title: "${title}"`);
      solved = true;
      break;
    }
    console.log("   Waiting for challenge to pass...");
    await sleep(2500);
  }

  if (!solved) {
    console.error("❌ Challenge timeout. Please rerun the script and try again.");
    await browser.close();
    chromeProc.kill();
    process.exit(1);
  }

  // Wait a moment for cookies to settle
  await sleep(2000);

  // Extract cookies
  console.log("[4] Extracting Cloudflare cookies...");
  const cookies = await context.cookies();
  const cfCookies = cookies.filter(c => c.name === "cf_clearance");

  if (cfCookies.length === 0) {
    console.error("❌ cf_clearance cookie not found! Make sure you cleared the challenge.");
    await browser.close();
    chromeProc.kill();
    process.exit(1);
  }

  const payload = {
    userAgent,
    cookies: cfCookies,
    refreshedAt: new Date().toISOString()
  };

  fs.writeFileSync(CF_COOKIE_FILE, JSON.stringify(payload, null, 2));
  console.log(`   ✅ Successfully wrote cookies & User-Agent -> ${CF_COOKIE_FILE}`);

  console.log("[5] Closing Chrome...");
  await browser.close();
  chromeProc.kill();
  console.log("\n🎉 All done! You can now run the scraper test using: npm test");
}

main().catch(console.error);
