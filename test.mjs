import { searchAnimePahe, getAnimePaheEpisodes, getAnimePahePlaySources, extractKwikStream } from "./animepahe.mjs";
import { destroySession } from "./session.mjs";

async function main() {
  const query = "Frieren";
  console.log(`[Test] Searching for "${query}" on AnimePahe...`);
  
  try {
    const results = await searchAnimePahe(query);
    if (results.length === 0) {
      console.log("No anime titles found matching query.");
      return;
    }
    
    console.log(`✅ Found ${results.length} result(s). Matching best candidate...`);
    const best = results[0];
    console.log(`   Title: "${best.title}" (session: ${best.session}, year: ${best.year})`);

    console.log(`\n[Test] Fetching episodes for anime session: ${best.session}...`);
    const episodes = await getAnimePaheEpisodes(best.session);
    console.log(`✅ Fetched ${episodes.length} episodes.`);
    
    if (episodes.length === 0) {
      console.log("No episodes found.");
      return;
    }

    const firstEp = episodes[0];
    console.log(`   First Episode: #${firstEp.number} (session: ${firstEp.session})`);

    console.log(`\n[Test] Retrieving play sources for Episode #${firstEp.number}...`);
    const sourcesData = await getAnimePahePlaySources(best.session, firstEp.session);
    if (!sourcesData || sourcesData.sources.length === 0) {
      console.log("Failed to retrieve play sources.");
      return;
    }

    console.log(`✅ Found ${sourcesData.sources.length} stream sources.`);
    const subSource = sourcesData.sources.find(s => s.lang === "sub");
    if (!subSource) {
      console.log("No subtitle sources found.");
      return;
    }

    console.log(`   Selected Source URL (Kwik): ${subSource.url}`);

    console.log(`\n[Test] Extracting direct HLS stream URL from Kwik...`);
    const directStream = await extractKwikStream(subSource.url, sourcesData.playUrl);
    if (!directStream) {
      console.log("Failed to extract HLS stream URL.");
      return;
    }

    console.log("\n🎉 PIPELINE SUCCESS!");
    console.log("-----------------------------------------------------------------");
    console.log("Direct HLS Stream URL:", directStream.directUrl);
    console.log("Stream Type:          ", directStream.type);
    console.log("-----------------------------------------------------------------");

  } catch (err) {
    console.error("❌ Pipeline failed with error:", err.message);
  } finally {
    console.log("\n[Test] Cleaning up session...");
    await destroySession();
    console.log("Done.");
  }
}

main().catch(console.error);
