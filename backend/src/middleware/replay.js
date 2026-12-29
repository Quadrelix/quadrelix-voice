// Makes a retried sentence safe. When the phone loses the network it cannot
// know whether the server already added the item, so it sends the same
// utterance_id again: the second request gets the first one's answer and the
// bill is not touched twice.
//
// In memory, like the rate limits: one instance serves the pilot, and a restart
// only forgets ids from the last few minutes.

const MAX_REMEMBERED = 1000;
const seen = new Map(); // key -> Promise<response body | null>

async function replayGuard(req, res, next) {
  const id = req.body?.utterance_id;
  if (typeof id !== "string" || !id || id.length > 64) return next();
  const key = `${req.shop.shop_id}:${id}`;

  // Waits for the first request if it is still running. A null answer means it
  // failed, so this attempt does the work.
  while (seen.has(key)) {
    const pending = seen.get(key);
    const body = await pending;
    if (body) return res.json(body);
    if (seen.get(key) === pending) seen.delete(key);
  }

  let settle;
  seen.set(key, new Promise((resolve) => { settle = resolve; }));
  if (seen.size > MAX_REMEMBERED) seen.delete(seen.keys().next().value);

  // Every path of the route answers through res.json, also when the phone has
  // already gone away, so this always settles.
  const send = res.json.bind(res);
  res.json = (body) => {
    res.json = send;
    const worked = res.statusCode < 300 && !body?.parse_error;
    settle(worked ? body : null);
    return send(body);
  };
  next();
}

module.exports = { replayGuard };
