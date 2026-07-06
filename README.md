# AnimePahe & Kwik Scraper with Cloudflare Bypass (CDP Session Sharing)

This repository contains a clean, production-ready ES Module codebase demonstrating how to scrape **AnimePahe** and **Kwik.cx** by bypassing Cloudflare's security layer. 

It handles two primary challenges:
1. **Cloudflare TLS Fingerprinting / JS Challenge Bypassing**: How to harvest clearance cookies by spawning a real Chrome instance, connecting via CDP, and injecting those credentials into headless Playwright sessions.
2. **Kwik Video Stream Extraction**: How to extract direct `.m3u8` playlists and stream segments, including solving the `p.a.c.k.e.r` obfuscation blocks headlessly.

---

## The Core Concept

### 1. Bypass automation-flag detections
Cloudflare uses fingerprinting checks, search behaviors, and flags like `navigator.webdriver` to identify automation scripts. By launching Chrome natively through node's `child_process.spawn` and *connecting* to it via CDP (Chrome DevTools Protocol) using Playwright, we keep all automation-agent signatures absent. Cloudflare views the connection as a normal browser instance.

### 2. Clearance Cookie & User-Agent Alignment
Once the challenge is solved headlessly or manually, we harvest the `cf_clearance` cookies and User-Agent. Since Cloudflare ties clearance cookies to the exact TLS fingerprints and `User-Agent` strings, we inject the identical `User-Agent` and cookies into our headless Chrome context before performing any scraper requests.

---

## File Structure

- `refresher.mjs`: Launches a headful Chrome browser, navigates to AnimePahe, waits for you to clear the Cloudflare challenge, and saves your clearance cookies + User-Agent to `cache/pahe_cf_cookies.json`.
- `session.mjs`: Manages a persistent, headless Chrome browser context, injects the cookies + User-Agent harvested by the refresher, and evaluates requests inside Chrome (via `fetch()`) to bypass TLS blocks.
- `animepahe.mjs`: Contains core scraper methods to search titles, paginate/fetch episodes, extract Kwik play links, and unpack obfuscated packer segments without using unsafe `eval`.
- `test.mjs`: End-to-end integration pipeline script to verify that searching, listing episodes, and extracting direct HLS links work successfully.

---

## Getting Started

### Prerequisites
- Node.js (v18+)
- Google Chrome installed on your machine (the scripts automatically locate it on Windows, macOS, and Linux).

### Installation
1. Initialize dependencies:
   ```bash
   npm install
   ```

### Bypassing Cloudflare (Manual Refresher)
To harvest valid Cloudflare bypass credentials:
1. Run the headed cookie refresher:
   ```bash
   npm run refresh
   ```
2. A Chrome window will open. Click any Cloudflare checkbox/CAPTCHA prompts if they appear. 
3. Once the homepage is loaded, the script will extract the cookies, write them to `cache/pahe_cf_cookies.json`, and close the browser.

### Running the Scraper
Run the integration test pipeline to verify that everything works headlessly:
```bash
npm test
```

You should see a successful output like this:
```text
[Test] Searching for "Frieren" on AnimePahe...
✅ Found 3 result(s). Matching best candidate...
   Title: "Frieren: Beyond Journey's End" (session: 9db1d6b5-b8bc-b377-aebd-5310257380fc, year: 2023)

[Test] Fetching episodes for anime session: 9db1d6b5-b8bc-b377-aebd-5310257380fc...
✅ Fetched 28 episodes.
   First Episode: #1 (session: 44c42917117acd6514df56cc10854f414aea33877fdf606e95591b344f4c13d9)

[Test] Retrieving play sources for Episode #1...
✅ Found 6 stream sources.
   Selected Source URL (Kwik): https://kwik.cx/e/iKAcIjd2ce0f

[Test] Extracting direct HLS stream URL from Kwik...

🎉 PIPELINE SUCCESS!
-----------------------------------------------------------------
Direct HLS Stream URL: https://vault-08.uwucdn.top/stream/08/13/2c42dca1bbf0c061e3add6d1874a1d01498fb3e29c62e17071b0b2802b4e8b06/uwu.m3u8
Stream Type:           hls
-----------------------------------------------------------------
```

---

## Advanced Notes

### Cache Expirations
The `.m3u8` playlist URLs and direct segment locations fetched from Kwik CDNs have **dynamic URLs that expire quickly** (in 3-5 minutes). 
Ensure you **never** cache the final `.m3u8` stream URLs for more than **1-2 minutes**, otherwise subsequent video playback attempts will fail with `400 Bad Request` or `bufferAddCodecError`! Always keep Kwik embed page URLs (which are static) cached and query the direct `.m3u8` playlist dynamically on start of playback.
