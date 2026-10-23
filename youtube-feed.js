// youtube-feed.js — post every new public YouTube upload (videos + Shorts) to a Discord webhook
const cfg = require("./config");
const db = require("./db");

const CHANNEL_ID = process.env.YT_CHANNEL_ID || "UCMjVV8GPmn8D0pcBWiuXUXQ";
const WEBHOOK = process.env.DISCORD_YT_WEBHOOK || "";
const EVERY_MS = Number(process.env.YT_POLL_SECONDS || 300) * 1000;
const KEY = "yt_posted";
// Videos already live when this feature shipped that should still be announced once
const ANNOUNCE_ON_SEED = (process.env.YT_ANNOUNCE_ON_SEED || "YsDoBY0dSfA").split(",").filter(Boolean);

const decode = (s) => s.replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'");

function parseFeed(xml) {
  return [...xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)].map((m) => {
    const e = m[1];
    const id = (e.match(/<yt:videoId>([^<]+)<\/yt:videoId>/) || [])[1];
    const title = decode((e.match(/<title>([^<]*)<\/title>/) || [])[1] || "");
    const link = (e.match(/<link rel="alternate" href="([^"]+)"/) || [])[1] || `https://www.youtube.com/watch?v=${id}`;
    const views = Number((e.match(/views="(\d+)"/) || [])[1] || 0);
    return { id, title, link, views };
  }).filter((v) => v.id);
}

function loadPosted() { try { return JSON.parse(db.getSetting(KEY) || "null"); } catch { return null; } }
function savePosted(ids) { db.setSetting(KEY, JSON.stringify(ids.slice(-300))); }

// Scheduled premieres show up in the feed before they air, always with 0 views.
// Anything with a view is live/public. (The watch page is avoided: it rate-limits server IPs.)
const isLiveNow = (v) => v.views > 0;

async function announce(v) {
  const isShort = v.link.includes("/shorts/");
  const url = isShort ? `https://youtube.com/shorts/${v.id}` : `https://youtu.be/${v.id}`;
  const res = await fetch(WEBHOOK, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      username: "Bones | OHWikiGuide",
      content: `${isShort ? "New Short" : "New video"} is up! **${v.title}**\n${url}`,
    }),
  });
  if (!res.ok) throw new Error(`webhook ${res.status} ${await res.text().catch(() => "")}`);
}

async function tick() {
  const r = await fetch(`https://www.youtube.com/feeds/videos.xml?channel_id=${CHANNEL_ID}`);
  if (!r.ok) throw new Error(`feed ${r.status}`);
  const vids = parseFeed(await r.text());
  let posted = loadPosted();
  if (!posted) {
    // First run: don't flood Discord with old uploads
    posted = vids.filter((v) => isLiveNow(v)).map((v) => v.id).filter((id) => !ANNOUNCE_ON_SEED.includes(id));
    savePosted(posted);
    console.log(`[youtube] seeded ${posted.length} existing uploads`);
  }
  for (const v of vids.reverse()) {
    if (posted.includes(v.id)) continue;
    if (!isLiveNow(v)) continue;
    await announce(v);
    posted.push(v.id);
    savePosted(posted);
    console.log(`[youtube] announced ${v.id} ${v.title}`);
  }
}

function start() {
  if (!WEBHOOK) { console.log("[youtube] DISCORD_YT_WEBHOOK not set; YouTube announcements off"); return; }
  const run = () => tick().catch((e) => console.error("[youtube]", e.message));
  setTimeout(run, 15000);
  setInterval(run, EVERY_MS);
  console.log(`[youtube] watching ${CHANNEL_ID} every ${EVERY_MS / 1000}s`);
}

module.exports = { start, parseFeed };
