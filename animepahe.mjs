import { paheEvaluateFetch, kwikGetHtml } from "./session.mjs";

/**
 * Search AnimePahe for a query.
 * Returns array of matches: { session, title, type, episodes, status, year, poster }
 */
export async function searchAnimePahe(query) {
  const url = `https://animepahe.pw/api?m=search&q=${encodeURIComponent(query)}`;
  const res = await paheEvaluateFetch(url);
  if (!res || res.status !== 200) return [];
  try {
    const text = res.isBinary ? Buffer.from(res.body, "base64").toString("utf-8") : res.body;
    const data = JSON.parse(text);
    return data.data || [];
  } catch (_) {
    return [];
  }
}

/**
 * Fetch all episodes for an AnimePahe anime session.
 * Paginates automatically.
 */
export async function getAnimePaheEpisodes(animeSession) {
  const episodes = [];
  let page = 1;
  while (true) {
    const url = `https://animepahe.pw/api?m=release&id=${animeSession}&sort=episode_asc&page=${page}`;
    const res = await paheEvaluateFetch(url);
    if (!res || res.status !== 200) break;

    try {
      const text = res.isBinary ? Buffer.from(res.body, "base64").toString("utf-8") : res.body;
      const data = JSON.parse(text);
      const list = data.data || [];
      if (list.length === 0) break;

      for (const item of list) {
        episodes.push({
          number: item.episode,
          title: item.title || `Episode ${item.episode}`,
          session: item.session,
          animeSession,
          thumbnail: item.snapshot,
          fansub: item.fansub,
          audio: item.audio,
          isDub: item.audio === "eng"
        });
      }

      if (page >= data.last_page) break;
      page++;
    } catch (err) {
      break;
    }
  }
  return episodes;
}

/**
 * Fetch all Kwik play sources (embed links) for a specific episode.
 */
export async function getAnimePahePlaySources(animeSession, epSession) {
  const url = `https://animepahe.pw/play/${animeSession}/${epSession}`;
  const res = await paheEvaluateFetch(url);
  if (!res || res.status !== 200) return null;

  try {
    const html = res.isBinary ? Buffer.from(res.body, "base64").toString("utf-8") : res.body;
    
    const sources = [];
    const matches = [...html.matchAll(/https?:\/\/kwik\.[a-z]+\/[ef]\/[A-Za-z0-9]+/g)];
    for (const m of matches) {
      const kwikUrl = m[0];
      if (!sources.some(s => s.url === kwikUrl)) {
        sources.push({
          url: kwikUrl,
          quality: "auto",
          audio: "jpn",
          lang: "sub"
        });
      }
    }

    return {
      sources,
      playUrl: url
    };
  } catch (err) {
    return null;
  }
}

/**
 * Decodes base-N strings (supporting base-62)
 */
function decodeBaseN(str, radix) {
  const chars = "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ";
  let num = 0;
  for (let i = 0; i < str.length; i++) {
    const char = str[i];
    const val = chars.indexOf(char);
    if (val === -1 || val >= radix) return NaN;
    num = num * radix + val;
  }
  return num;
}

/**
 * Unpacks a p.a.c.k.e.r packed string without using unsafe eval()
 */
function unpackPacker(packed) {
  try {
    const splitIndex = packed.lastIndexOf(".split(");
    if (splitIndex === -1) return null;

    const separatorMatch = packed.substring(splitIndex).match(/\.split\(['"](.+?)['"]\)/);
    const separator = separatorMatch ? separatorMatch[1].replace(/\\/g, "") : "|";

    let wordsEndQuoteIdx = splitIndex - 1;
    while (wordsEndQuoteIdx > 0 && packed[wordsEndQuoteIdx] !== "'" && packed[wordsEndQuoteIdx] !== '"') {
      wordsEndQuoteIdx--;
    }
    if (wordsEndQuoteIdx <= 0) return null;
    const wordsQuoteChar = packed[wordsEndQuoteIdx];

    let wordsStartQuoteIdx = wordsEndQuoteIdx - 1;
    while (wordsStartQuoteIdx > 0) {
      if (packed[wordsStartQuoteIdx] === wordsQuoteChar && packed[wordsStartQuoteIdx - 1] !== "\\") {
        break;
      }
      wordsStartQuoteIdx--;
    }
    if (wordsStartQuoteIdx <= 0) return null;

    const wordsStr = packed.substring(wordsStartQuoteIdx + 1, wordsEndQuoteIdx);
    const words = wordsStr.split(separator);

    const bodyStartMatch = packed.match(/return\s+p\}\s*\(\s*(['"])/);
    if (!bodyStartMatch) return null;

    const bodyQuoteChar = bodyStartMatch[1];
    const lastReturnIdx = packed.lastIndexOf("return p");
    const bodyStartIdx = packed.indexOf(bodyQuoteChar, lastReturnIdx);
    if (bodyStartIdx === -1) return null;

    let bodyEndIdx = bodyStartIdx + 1;
    while (bodyEndIdx < packed.length) {
      if (packed[bodyEndIdx] === bodyQuoteChar && packed[bodyEndIdx - 1] !== "\\") {
        break;
      }
      bodyEndIdx++;
    }
    if (bodyEndIdx >= packed.length) return null;

    const body = packed.substring(bodyStartIdx + 1, bodyEndIdx);

    const middleStr = packed.substring(bodyEndIdx + 1, wordsStartQuoteIdx);
    const numMatches = middleStr.match(/\d+/g);
    if (!numMatches || numMatches.length < 2) return null;

    const radix = parseInt(numMatches[0], 10);

    const decoded = body.replace(/\b(\w+)\b/g, (token) => {
      const idx = decodeBaseN(token, radix);
      if (isNaN(idx)) return token;
      return words[idx] || token;
    });

    return decoded;
  } catch (_) {
    return null;
  }
}

/**
 * Resolves a Kwik embed URL to its direct .m3u8 stream HLS link
 */
export async function extractKwikStream(kwikUrl, referer) {
  try {
    const html = await kwikGetHtml(kwikUrl, referer);
    if (!html) return null;

    // 1. Try direct regex match
    const directMatch = html.match(/https?:\/\/[^\s"'<>]+\.m3u8(?:[^\s"'<>]*)/);
    if (directMatch) {
      return { directUrl: directMatch[0], type: "hls" };
    }

    // 2. Unpack packer strings
    const matches = html.match(/eval\s*\(\s*function\s*\(p,a,c,k,e,[rdb]\)[\s\S]+?\.split\(['"].+?['"]\)\s*,\s*0\s*,\s*\{\}\s*\)\s*\)/gi);
    if (!matches) return null;

    for (const m of matches) {
      const unpacked = unpackPacker(m);
      if (unpacked) {
        const m3u8Match = unpacked.match(/https?:\/\/[^\s"'|\\<>]+\.m3u8(?:[^\s"'|\\<>]*)/);
        if (m3u8Match) {
          return { directUrl: m3u8Match[0], type: "hls" };
        }
      }
    }
    return null;
  } catch (err) {
    console.error("[Kwik] extractKwikStream error:", err.message);
    return null;
  }
}
