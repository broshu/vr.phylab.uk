// vr.phylab.uk — Hammer throw: the live link between the headset and the big screen (/api/hammer).
// One fixed room for the whole site (only one student throws at a time): the headset page joins as "headset", the big
// screen page as "screen", with nothing to type. The connection comes back by itself after it drops.
// Only one headset page sends at a time: the one opened (or brought back to the front, or put into VR) last. Those
// moments "claim" the link and take it over; when the connection just comes back by itself it is not a claim, and the
// room turns it away if another page has the link, so an old tab left open in the headset's browser, waking up and
// reconnecting, can't take the link from the page in use. A page that has been taken over waits quietly until it is
// used again. (No clocks are compared, so a computer with its clock wrong can't win either.)
// On a poor network a connection can also die without closing: each side sends a "ping" every 5 s, the room answers
// "pong" (with whether a headset is sending), and a connection that has heard nothing for 15 s is closed and opened
// again.
export function connect(role, { onMessage = () => {}, onStatus = () => {} } = {}) {
  const id = Math.random().toString(36).slice(2, 10);
  let claiming = true, ws = null, wait = 500, stopped = false, timer = 0, heard = 0;
  globalThis.setInterval(() => {
    if (stopped || !ws) return;
    if (ws.readyState === 1) { try { ws.send('{"t":"ping"}'); } catch (err) { /* closing */ } }
    if ((ws.readyState === 0 || ws.readyState === 1) && Date.now() - heard > 15000) {
      // nothing heard for 15 s: this connection is dead even if it hasn't closed; start a new one
      const old = ws; ws = null; old.onclose = null; try { old.close(); } catch (err) { /* gone */ }
      onStatus("offline"); open();
    }
  }, 5000);
  const url = () => `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/api/hammer?role=${role}&id=${id}&claim=${claiming ? 1 : 0}`;
  function open() {
    clearTimeout(timer);
    onStatus("connecting");
    ws = new WebSocket(url());
    ws.onopen = () => { wait = 500; claiming = false; onStatus("online"); };
    heard = Date.now();
    ws.onmessage = (e) => { heard = Date.now(); let m; try { m = JSON.parse(e.data); } catch (err) { return; } onMessage(m); };
    const me = ws;
    ws.onclose = (e) => {
      if (me !== ws) return;                       // an old connection, already replaced by claim()
      onStatus(e.code === 4000 ? "replaced" : "offline");
      if (stopped || e.code === 4000) return;      // a newer headset page sends now
      timer = setTimeout(open, wait); wait = Math.min(wait * 2, 5000);
    };
  }
  open();
  /** This page is the one in use now (opened, brought to the front, put into VR): take the link over. */
  function claim() {
    if (stopped) return;
    claiming = true; wait = 500;
    const old = ws; ws = null;
    if (old) { old.onclose = null; try { old.close(1000); } catch (err) { /* gone */ } }
    open();
  }
  if (role === "headset" && typeof document !== "undefined" && document.addEventListener) {
    document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") claim(); });
  }
  return {
    claim,
    send(m) { if (ws && ws.readyState === 1) ws.send(JSON.stringify(m)); },
    get online() { return !!ws && ws.readyState === 1; },
    close() { stopped = true; if (ws) ws.close(); },
  };
}

/** Round the numbers of a point for sending (millimetres are plenty). */
export const pack = (p) => p.map((x) => Math.round(x * 1000) / 1000);
