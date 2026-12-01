// Counting people, not robots (fixed version). Shared by every site Worker; copy this file to each one's src/visit.js.
// A page opening is counted when the page itself reports it: the Worker adds a tiny script to HTML pages, and one second
// after load (or when the visitor leaves/hides the tab, if sooner) the script posts to /__hit, which writes one row to the
// "visits" dataset. Rows from cloud-server networks are written with blob6 = "dc" (hidden by default, never deleted).
// Columns: index1 = host, blob1 = path, blob2 = country, blob3 = city, blob4 = device, blob5 = network, blob6 = "ok" | "dc".

// Only strings that really identify automated clients. (Removed: check, scan, monitor — they match no common crawler
// that the other words do not already catch, but can match unrelated UA text.)
const BOT_UA = /bot|crawl|spider|slurp|preview|curl|wget|headless|python|java\/|go-http|axios|node-fetch|uptime|pingdom|lighthouse|facebookexternalhit/i;
const isBot = (ua) => BOT_UA.test(String(ua).replace(/cubot/gi, ""));   // "Cubot" is a phone brand, not a bot
const SERVER_NETWORK = /amazon|\baws\b|google (llc|cloud)|microsoft|azure|hetzner|\bovh|digitalocean|linode|vultr|oracle|alibaba|tencent|huawei cloud|contabo|leaseweb|scaleway|choopa|m247|datacamp|hosting|data ?cent(er|re)|\bvps\b|colocation/i;

// Storage can be blocked (some in-app browsers, "block all cookies"): that must never stop the count, so storage only
// de-duplicates and is wrapped separately from the send. If sendBeacon is refused, fall back to fetch(keepalive).
const SCRIPT = '<script>(function(){var sent=0;function seen(k){try{return sessionStorage.getItem(k)}catch(e){return null}}function mark(k){try{sessionStorage.setItem(k,"1")}catch(e){}}function go(){if(sent)return;var k="hit:"+location.pathname;if(seen(k))return;sent=1;mark(k);var u="/__hit?p="+encodeURIComponent(location.pathname),ok=false;try{ok=navigator.sendBeacon&&navigator.sendBeacon(u)}catch(e){}if(!ok){try{fetch(u,{method:"POST",keepalive:true})}catch(e){}}}function arm(){setTimeout(go,1000)}if(document.readyState==="loading")addEventListener("DOMContentLoaded",arm);else arm();addEventListener("pagehide",go);document.addEventListener("visibilitychange",function(){if(document.visibilityState==="hidden")go()})})()</script>';

// Call for every GET page request (not only paths ending in "/" or ".html"): it already checks that the response is HTML.
export function withCounter(request, response) {
  if (typeof HTMLRewriter === "undefined") return response;   // not in a Worker (e.g. Node tests)
  if (request.method !== "GET" || response.status !== 200) return response;
  if (!(response.headers.get("content-type") || "").includes("text/html")) return response;
  if (isBot(request.headers.get("User-Agent") || "")) return response;
  return new HTMLRewriter().on("body", { element(e) { e.append(SCRIPT, { html: true }); } }).transform(response);
}

// "Same site" check that cannot throw: Origin can be the string "null" (privacy modes, sandboxed frames), which made
// new URL(origin) throw and the whole hit be dropped.
function sameSite(request, url) {
  const fetchSite = request.headers.get("Sec-Fetch-Site");
  if (fetchSite) return fetchSite === "same-origin" || fetchSite === "none";
  const origin = request.headers.get("Origin");
  if (!origin || origin === "null") return true;
  try { return new URL(origin).host === url.host; } catch (e) { return false; }
}

// POST /__hit
export function hit(request, env) {
  const url = new URL(request.url);
  const ua = request.headers.get("User-Agent") || "";
  let path = url.searchParams.get("p") || "";
  if (request.method === "POST" && path.startsWith("/") && !isBot(ua) && sameSite(request, url)) {
    path = path.slice(0, 200);                       // long paths are cut, not thrown away
    const cf = request.cf || {};
    const org = String(cf.asOrganization || "").slice(0, 80);
    const device = /OculusBrowser|Quest|Pico|VisionOS|Vision Pro/i.test(ua) ? "headset" : /iPad|Tablet/i.test(ua) ? "tablet" : /Mobi|iPhone|Android/i.test(ua) ? "phone" : "desktop";
    const kind = SERVER_NETWORK.test(org) ? "dc" : "ok";
    try { env.VISITS?.writeDataPoint({ indexes: [url.hostname], blobs: [path, cf.country || "", cf.city || "", device, org || "unknown", kind], doubles: [1] }); } catch (e) { /* never block a page */ }
  }
  return new Response(null, { status: 204 });
}
