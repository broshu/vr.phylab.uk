// vr.phylab.uk — Hammer throw: the live link between the headset and the big screen (/api/hammer).
// One fixed room for the whole site (only one student throws at a time): the headset page joins as "headset", the big
// screen page as "screen", with nothing to type. A newer headset takes over from an older one.
// The connection comes back by itself after it drops.
export function connect(role, { onMessage = () => {}, onStatus = () => {} } = {}) {
  const url = `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/api/hammer?role=${role}`;
  let ws = null, wait = 500, stopped = false;
  function open() {
    onStatus("connecting");
    ws = new WebSocket(url);
    ws.onopen = () => { wait = 500; onStatus("online"); };
    ws.onmessage = (e) => { let m; try { m = JSON.parse(e.data); } catch (err) { return; } onMessage(m); };
    ws.onclose = (e) => {
      onStatus(e.code === 4000 ? "replaced" : "offline");
      if (stopped || e.code === 4000) return;      // another headset took over: that one sends now
      setTimeout(open, wait); wait = Math.min(wait * 2, 5000);
    };
  }
  open();
  return {
    send(m) { if (ws && ws.readyState === 1) ws.send(JSON.stringify(m)); },
    get online() { return !!ws && ws.readyState === 1; },
    close() { stopped = true; if (ws) ws.close(); },
  };
}

/** Round the numbers of a point for sending (millimetres are plenty). */
export const pack = (p) => p.map((x) => Math.round(x * 1000) / 1000);
