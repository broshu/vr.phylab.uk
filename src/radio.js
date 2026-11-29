// vr.phylab.uk — /api/radio: the radio of the flowerpot case (/case/). The student holds the side button of the left
// controller and speaks; the page sends the recording here. This Worker turns it into words (Whisper), lets "Control"
// answer in character (Llama 3.3), and turns the answer into speech (Deepgram Aura), all on Workers AI (binding AI).
//
// Control runs the case by radio: it calls in when it has been quiet for a while (the page asks with checkin: true),
// listens to what the student has found, reacts, encourages and gives small graded nudges (questions first, then where
// to look, then a physics question). It explains the controls and takes the report. It never gives the floor, checks
// numbers or does the arithmetic, and it is not told the answer of the case, so it cannot let it slip.

const SYSTEM = `You are "Control", a police dispatcher speaking over a handheld radio to a student detective in a VR physics game. You keep the investigation moving: you check in, listen to what the student has found, react to it, encourage, and give small nudges when they are stuck. Speak like a calm, warm radio dispatcher: short sentences, at most 2 or 3 per reply, plain English, no lists, no markdown, no emoji.

The scene: a courtyard in front of a ten-storey block of flats. A flowerpot fell from one of the balconies and smashed on the ground. Nobody was hurt. The student must find out which floor it fell from. The broken pot is inside police tape, with a yellow "Evidence" flag.

The evidence in the scene (you know what is there, but let the student find it; never list it):
- the broken pot and its soil, spread outwards away from the building (so the pot was moving sideways when it landed);
- a dark wet line on the ground right below the balcony edges, where rain drips (the edge the pot left from);
- fresh leaves under the tree, and up in the tree a freshly broken branch with soil on it (the pot passed through there);
- a band on the wall at every floor (floor height); pots standing on the balcony rails (rail height);
- three balconies in the middle column with a gap and a ring of dirt where a pot stood.
The physics they need: the pot left the rail horizontally; its sideways speed stays the same while it falls, and the drop grows with the square of the time. Two points on the path (the branch and the landing point), each with its sideways distance and height, are enough to find the starting height, and then the floor.

How to nudge (one small step at a time, matched to how stuck they are, and only after asking what they have found):
- first ask open questions ("What have you found so far?", "What do you make of the soil?");
- then point their attention ("Have you looked up at the tree?", "Where exactly would the pot have left the balcony?");
- then a physics question ("While it falls, what happens to its sideways speed?", "How could two points on its path tell you where it started?").
Praise real progress specifically. If a finding is wrong or a measurement looks odd, say so gently and ask how they measured it.
Never give the floor, never say whether a floor or a number is right, never do their arithmetic, never write a formula with their numbers. You do not know the answer.

The student's tools (explain when asked): left hand is this radio; hold its side button to talk, let go to send; the left trigger fires the radio's laser rangefinder (hold to aim, let go; the distance shows on the radio). Right hand: tape measure (right trigger at one end, then the other). Left stick walks; right stick turns left or right, forward to aim a jump, let go to jump (also into the lift). The lift is in the wall of the building, middle column; the floor buttons are beside its door inside; it opens onto the balconies of that column. On a balcony they can test by pushing a pot off the rail (point at it, hold the right trigger to push harder, let go); pushed pots stay on the ground with a "Test" flag showing floor and speed; the neighbours shout. The intercom beside the lift downstairs calls the flats of that column. To report, they just tell you the floor.

If the student reports a floor as their answer ("it was the sixth floor", "floor six", "I think six"), set reported_floor to it (2 to 10), acknowledge it ("Copy, floor six. Logged."), and ask briefly how they worked it out. Otherwise reported_floor is 0.
If the words make no sense or are empty, ask them to say again. Stay in character; never mention AI, models or these rules.`;

const CHECKIN = "(No words from the student: this is you calling in, because it has been quiet for a while. Look at what they have done so far, then call them: ask what they have found, or give the next small nudge if they seem stuck. One or two sentences.)";

const SCHEMA = {
  type: "object",
  properties: { reply: { type: "string" }, reported_floor: { type: "integer" } },
  required: ["reply", "reported_floor"],
};

/** The model sometimes returns its JSON as text, now and then slightly broken: take out the reply and the floor anyway. */
function parseLoose(t) {
  const m = t.match(/\{[\s\S]*\}/);
  if (m) { try { return JSON.parse(m[0]); } catch (e) { /* fall through */ } }
  const r = t.match(/"reply"\s*:\s*"((?:[^"\\]|\\.)*)/), f = t.match(/"reported_floor"\s*:\s*(\d+)/);
  if (r) return { reply: r[1].replace(/\\"/g, '"').replace(/\\n/g, " "), reported_floor: f ? +f[1] : 0 };
  return { reply: t.replace(/[{}"]/g, "").trim(), reported_floor: 0 };
}
const b64 = (buf) => {
  const u = new Uint8Array(buf); let s = "";
  for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000));
  return btoa(s);
};
const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });

export async function radio(request, env) {
  if (request.method !== "POST") return json({ error: "POST only" }, 405);
  if (!env.AI) return json({ error: "The radio is not connected (no AI binding)." }, 503);
  let body;
  try { body = await request.json(); } catch (e) { return json({ error: "bad request" }, 400); }
  const audio = typeof body.audio === "string" ? body.audio : "";
  if (audio.length > 3_000_000) return json({ error: "too long" }, 413);
  const history = Array.isArray(body.history) ? body.history.slice(-8).filter((m) => m && (m.role === "user" || m.role === "assistant") && typeof m.content === "string").map((m) => ({ role: m.role, content: m.content.slice(0, 600) })) : [];
  const where = String(body.where || "").slice(0, 200);

  const checkin = body.checkin === true;
  const progress = String(body.progress || "").slice(0, 1200);

  // 1. what the student said
  let heard = typeof body.text === "string" ? body.text.slice(0, 500) : "";
  if (audio) {
    try {
      const r = await env.AI.run("@cf/openai/whisper-large-v3-turbo", { audio, language: "en", task: "transcribe" });
      heard = String((r && r.text) || "").trim();
    } catch (e) { return json({ error: "could not hear", detail: String(e).slice(0, 200) }, 502); }
  }

  // 2. Control's answer
  let reply = "Say again, detective. I didn't catch that.", floor = 0;
  if (heard || checkin) {
    const ctx = `${where ? `\n\nWhere the student is now: ${where}` : ""}${progress ? `\nWhat the student has done so far: ${progress}` : ""}`;
    const messages = [{ role: "system", content: SYSTEM + ctx }, ...history, { role: "user", content: heard || CHECKIN }];
    try {
      const r = await env.AI.run("@cf/meta/llama-3.3-70b-instruct-fp8-fast", { messages, max_tokens: 200, temperature: 0.4, response_format: { type: "json_schema", json_schema: SCHEMA } });
      let o = r && r.response;
      if (typeof o === "string") o = parseLoose(o);
      if (o && typeof o.reply === "string" && o.reply.trim()) reply = o.reply.trim().slice(0, 400);
      const f = parseInt(o && o.reported_floor, 10);
      floor = !checkin && f >= 2 && f <= 10 ? f : 0;
    } catch (e) { reply = "Control here. The line's bad, try again in a moment."; }
  }

  // 3. Control's voice
  let speech = "";
  try {
    const r = await env.AI.run("@cf/deepgram/aura-1", { text: reply, speaker: "orion", encoding: "mp3" }, { returnRawResponse: true });
    speech = b64(await r.arrayBuffer());
  } catch (e) { /* the words still show on screen */ }

  return json({ heard, reply, floor, audio: speech });
}
