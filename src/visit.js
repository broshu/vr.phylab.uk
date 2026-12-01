// Counting people, not robots. A page opening is counted only when the page itself says so:
// the Worker adds a tiny script to each HTML page; one second after the page has been read in a real browser (or when the visitor leaves, if sooner), the script posts one
// small message to /__hit, and only then is one line written to the shared "visits" dataset (read by stats.phylab.uk).
// Robots that only download the HTML never run the script. Robots that do run it mostly come from cloud-server networks,
// so those are written with blob6 = "dc" and hidden by default. No IP address and no cookie are stored.
// Columns: index1 = host name, blob1 = path, blob2 = country, blob3 = city, blob4 = device (headset / phone / tablet / desktop), blob5 = network name, blob6 = "ok" or "dc".
const BOT_UA = /bot|crawl|spider|slurp|preview|curl|wget|headless|python|java\/|go-http|axios|node-fetch|monitor|uptime|scan|check/i;
const SERVER_NETWORK = /amazon|\baws\b|google (llc|cloud)|microsoft|azure|hetzner|\bovh|digitalocean|linode|vultr|oracle|alibaba|tencent|huawei cloud|contabo|leaseweb|scaleway|choopa|m247|datacamp|hosting|data ?cent(er|re)|\bvps\b|colocation/i;

const SCRIPT = '<script>(function(){var sent=0;function go(){if(sent)return;try{var k="hit:"+location.pathname;if(sessionStorage.getItem(k))return;sessionStorage.setItem(k,"1");sent=1;navigator.sendBeacon("/__hit?p="+encodeURIComponent(location.pathname))}catch(e){}}function arm(){setTimeout(go,1000)}if(document.readyState==="loading")addEventListener("DOMContentLoaded",arm);else arm();addEventListener("pagehide",go)})()</script>';

// an HTML page that should carry the counting script (called for page requests only)
export function withCounter(request, response) {
  if (request.method !== "GET" || response.status !== 200) return response;
  if (!(response.headers.get("content-type") || "").includes("text/html")) return response;
  if (BOT_UA.test(request.headers.get("User-Agent") || "")) return response;
  return new HTMLRewriter().on("body", { element(e) { e.append(SCRIPT, { html: true }); } }).transform(response);
}

// POST /__hit
export function hit(request, env) {
  const url = new URL(request.url);
  const ua = request.headers.get("User-Agent") || "";
  const origin = request.headers.get("Origin");
  const path = url.searchParams.get("p") || "";
  if (request.method === "POST" && path.startsWith("/") && path.length <= 200 && !BOT_UA.test(ua) && (!origin || new URL(origin).host === url.host)) {
    const cf = request.cf || {};
    const org = String(cf.asOrganization || "").slice(0, 80);
    const device = /OculusBrowser|Quest|Pico|VisionOS|Vision Pro/i.test(ua) ? "headset" : /iPad|Tablet/i.test(ua) ? "tablet" : /Mobi|iPhone|Android/i.test(ua) ? "phone" : "desktop";
    const kind = SERVER_NETWORK.test(org) ? "dc" : "ok";
    try { env.VISITS?.writeDataPoint({ indexes: [url.hostname], blobs: [path, cf.country || "", cf.city || "", device, org || "unknown", kind], doubles: [1] }); } catch (e) { /* never block a page */ }
  }
  return new Response(null, { status: 204 });
}
