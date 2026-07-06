import { chromium } from "playwright-core";
import { spawn, execSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const CACHE_DIR = path.resolve("./cache");
const PROFILE_DIR = path.join(CACHE_DIR, "chrome-profile-headless");
const CF_COOKIE_FILE = path.join(CACHE_DIR, "pahe_cf_cookies.json");
const CDP_PORT = 9240;
const BASE_URL = "https://animepahe.pw";

let _chromeProc = null;
let _browser = null;
let _page = null;
let _ready = false;
let _initPromise = null;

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

// Kill processes holding the CDP port
function killStalePort(port) {
  try {
    if (process.platform === "win32") {
      const stdout = execSync(`netstat -ano | findstr :${port}`, { stdio: ["ignore", "pipe", "ignore"] }).toString();
      const lines = stdout.split("\n");
      for (const line of lines) {
        if (line.includes("LISTENING")) {
          const parts = line.trim().split(/\s+/);
          const pid = parts[parts.length - 1];
          if (pid && pid !== "0") {
            execSync(`taskkill /F /PID ${pid}`, { stdio: "ignore" });
          }
        }
      }
    } else {
      execSync(`lsof -t -i:${port} | xargs kill -9`, { stdio: "ignore" });
    }
  } catch (_) {}
}

async function startSession() {
  if (!fs.existsSync(CF_COOKIE_FILE)) {
    throw new Error(`Cloudflare cookie file not found at ${CF_COOKIE_FILE}. Please run: npm run refresh`);
  }

  const { userAgent, cookies } = JSON.parse(fs.readFileSync(CF_COOKIE_FILE, "utf-8"));
  const chromePath = findChrome();
  if (!chromePath) throw new Error("Chrome binary not found.");

  killStalePort(CDP_PORT);

  console.log("[PaheSession] Starting headless Chrome process...");
  _chromeProc = spawn(chromePath, [
    `--remote-debugging-port=${CDP_PORT}`,
    `--user-data-dir=${PROFILE_DIR}`,
    `--user-agent=${userAgent}`,
    "--headless=new",
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-popup-blocking",
    "--disable-web-security", // Disables CORS checking so we can fetch cross-origin CDNs freely
    "--window-size=1280,800",
    BASE_URL
  ], { detached: false, stdio: "ignore" });

  _chromeProc.on("exit", () => {
    _browser = null; _page = null; _ready = false; _initPromise = null;
  });

  const ok = await waitForCDP(CDP_PORT);
  if (!ok) throw new Error("DevTools did not become available.");

  _browser = await chromium.connectOverCDP(`http://127.0.0.1:${CDP_PORT}`);
  const context = _browser.contexts()[0] || (await _browser.newContext());
  
  // Inject saved Cloudflare clearance cookies
  if (cookies) {
    await context.addCookies(cookies);
    console.log(`[PaheSession] Injected ${cookies.length} Cloudflare clearance cookies.`);
  }

  _page = (context.pages()[0]) || (await context.newPage());

  // Navigate page to verify session passes CF
  await _page.goto(BASE_URL, { waitUntil: "commit" });
  _ready = true;
  console.log("[PaheSession] Session successfully initialized and verified.");
}

export async function ensureSession() {
  if (_ready && _page) return;
  if (_initPromise) return _initPromise;
  _initPromise = startSession().catch(err => {
    _initPromise = null;
    throw err;
  });
  return _initPromise;
}

export async function destroySession() {
  _ready = false;
  _initPromise = null;
  if (_browser) {
    await _browser.close().catch(() => {});
    _browser = null;
  }
  if (_chromeProc) {
    _chromeProc.kill();
    _chromeProc = null;
  }
}

/**
 * Evaluates fetch inside the Chrome tab to download media segments (bypasses CF TLS fingerprinting).
 */
export async function paheEvaluateFetch(url, headers = {}) {
  await ensureSession();
  try {
    const result = await _page.evaluate(
      async ([url, headers]) => {
        const res = await fetch(url, { headers });
        const contentType = res.headers.get("content-type") || "";
        const isPlaylist = url.includes(".m3u8") || contentType.includes("mpegurl") || contentType.includes("application/x-mpegURL");
        const isBinary = !isPlaylist;
        
        if (isBinary) {
          const buffer = await res.arrayBuffer();
          // Convert array buffer to base64 chunked to avoid stack overflow
          const bytes = new Uint8Array(buffer);
          let binary = "";
          const len = bytes.byteLength;
          for (let i = 0; i < len; i += 8192) {
            binary += String.fromCharCode.apply(null, bytes.subarray(i, Math.min(i + 8192, len)));
          }
          const base64 = btoa(binary);
          return { status: res.status, headers: Object.fromEntries(res.headers.entries()), body: base64, isBinary: true };
        } else {
          const text = await res.text();
          return { status: res.status, headers: Object.fromEntries(res.headers.entries()), body: text, isBinary: false };
        }
      },
      [url, headers]
    );
    return result;
  } catch (err) {
    console.error("[PaheSession] paheEvaluateFetch failed:", err.message);
    return null;
  }
}

/**
 * Directly navigate to a Kwik embed page in Chrome and extract its HTML content
 */
export async function kwikGetHtml(kwikUrl, referer) {
  await ensureSession();
  try {
    await _page.goto(kwikUrl, {
      referer: referer || BASE_URL,
      waitUntil: "commit",
      timeout: 20000
    });
    
    // Wait for the scripts to resolve
    await sleep(2500);
    const html = await _page.content();

    // Re-verify/navigate back to BASE_URL to release the tab
    await _page.goto(BASE_URL, { waitUntil: "commit", timeout: 10000 }).catch(() => {});
    return html;
  } catch (err) {
    console.warn(`[PaheSession] kwikGetHtml failed for ${kwikUrl}:`, err.message);
    await _page.goto(BASE_URL, { waitUntil: "commit", timeout: 10000 }).catch(() => {});
    return null;
  }
}
