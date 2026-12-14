import test from "node:test";
import assert from "node:assert/strict";
import { classifyTokenPoll, createTwitchAuthManager, normalizeTwitchClientId, startDeviceFlow } from "../src/twitch-auth.mjs";

const CLIENT_ID = "abcdefghij0123456789abcd";

function jsonResponse(status, body) {
  return { status, ok: status >= 200 && status < 300, json: async () => body };
}

/** Nachgebauter Twitch-Server: zwei Mal „pending“, dann Token. */
function fakeTwitch() {
  const calls = [];
  let polls = 0;
  const fetchImpl = async (url, init = {}) => {
    const form = init.body ? Object.fromEntries(new URLSearchParams(init.body)) : {};
    calls.push({ url: String(url), form, headers: init.headers || {} });
    if (url === "https://id.twitch.tv/oauth2/device") {
      assert.equal(form.client_id, CLIENT_ID);
      assert.equal(form.scopes, "channel:read:stream_key");
      return jsonResponse(200, { device_code: "dev-123", user_code: "ABCD-EFGH", verification_uri: "https://www.twitch.tv/activate?public=true&device-code=ABCD-EFGH", expires_in: 1800, interval: 5 });
    }
    if (url === "https://id.twitch.tv/oauth2/token" && form.grant_type === "urn:ietf:params:oauth:grant-type:device_code") {
      assert.equal(form.device_code, "dev-123");
      assert.equal(form.client_secret, undefined, "public clients send no secret");
      polls += 1;
      if (polls < 3) return jsonResponse(400, { status: 400, message: "authorization_pending" });
      return jsonResponse(200, { access_token: "access-1", refresh_token: "refresh-1", expires_in: 14000, scope: ["channel:read:stream_key"], token_type: "bearer" });
    }
    if (url === "https://id.twitch.tv/oauth2/token" && form.grant_type === "refresh_token") {
      assert.equal(form.refresh_token, "refresh-1");
      return jsonResponse(200, { access_token: "access-2", refresh_token: "refresh-2", expires_in: 14000 });
    }
    if (url === "https://api.twitch.tv/helix/users") {
      assert.equal(init.headers["Client-Id"], CLIENT_ID);
      return jsonResponse(200, { data: [{ id: "4711", login: "nachtsender", display_name: "NachtSender" }] });
    }
    if (url === "https://api.twitch.tv/helix/streams/key?broadcaster_id=4711") {
      const token = init.headers.Authorization;
      return jsonResponse(200, { data: [{ stream_key: token === "Bearer access-2" ? "live_4711_neu" : "live_4711_alt" }] });
    }
    if (url === "https://id.twitch.tv/oauth2/revoke") return jsonResponse(200, {});
    throw new Error(`unexpected ${url}`);
  };
  return { fetchImpl, calls };
}

/** Timer, die der Test selbst auslöst. */
function manualTimers() {
  const queue = [];
  return {
    setTimer: (fn) => { queue.push(fn); return queue.length; },
    clearTimer: () => {},
    async tick() { const fn = queue.shift(); if (fn) await fn(); }
  };
}

test("client ids and token poll answers are classified", () => {
  assert.equal(normalizeTwitchClientId(` ${CLIENT_ID} `), CLIENT_ID);
  assert.throws(() => normalizeTwitchClientId("not valid!"), /Client-ID/);
  assert.equal(classifyTokenPoll({ status: 400, ok: false, body: { message: "authorization_pending" } }).state, "pending");
  assert.equal(classifyTokenPoll({ status: 400, ok: false, body: { message: "slow_down" } }).state, "slow_down");
  assert.equal(classifyTokenPoll({ status: 400, ok: false, body: { message: "invalid device code" } }).state, "expired");
  assert.equal(classifyTokenPoll({ status: 200, ok: true, body: { access_token: "x" } }).state, "ok");
});

test("device code flow links the account, stores tokens and hands over the stream key", async () => {
  const { fetchImpl, calls } = fakeTwitch();
  const timers = manualTimers();
  let saved = null;
  const keys = [];
  const manager = createTwitchAuthManager({
    fetchImpl, ...timers,
    store: { load: () => saved, save: value => { saved = value; } },
    onStreamKey: async key => { keys.push(key); },
    onDisconnect: async () => { keys.push("<cleared>"); }
  });
  await assert.rejects(manager.connect(), /Client-ID/);
  await manager.setClientId(CLIENT_ID);
  const pending = await manager.connect();
  assert.equal(pending.pending.userCode, "ABCD-EFGH");
  assert.match(pending.pending.verificationUri, /twitch\.tv\/activate/);
  await timers.tick(); // pending
  await timers.tick(); // pending
  assert.equal(manager.status().linked, false);
  await timers.tick(); // token
  const linked = manager.status();
  assert.equal(linked.linked, true);
  assert.equal(linked.displayName, "NachtSender");
  assert.equal(linked.pending, null);
  assert.deepEqual(keys, ["live_4711_alt"]);
  assert.equal(saved.refreshToken, "refresh-1");
  assert.equal(JSON.stringify(manager.status()).includes("refresh-1"), false, "tokens never appear in the public status");

  assert.equal(await manager.refreshStreamKey(), "live_4711_neu");
  assert.equal(saved.refreshToken, "refresh-2", "rotated refresh token is stored");

  await manager.disconnect();
  assert.equal(manager.status().linked, false);
  assert.equal(saved.clientId, CLIENT_ID);
  assert.equal(saved.refreshToken, undefined);
  assert.ok(calls.some(call => call.url.endsWith("/revoke") && call.form.token === "access-2"));
  assert.equal(keys.at(-1), "<cleared>");
});

test("a denied or failing start surfaces a clear error", async () => {
  await assert.rejects(startDeviceFlow(CLIENT_ID, async () => jsonResponse(400, { message: "invalid client" })), /Öffentlich/);
  const timers = manualTimers();
  let saved = { clientId: CLIENT_ID };
  const manager = createTwitchAuthManager({
    ...timers,
    fetchImpl: async url => url.endsWith("/device")
      ? jsonResponse(200, { device_code: "d", user_code: "U", verification_uri: "https://www.twitch.tv/activate", expires_in: 1800, interval: 5 })
      : jsonResponse(400, { message: "access_denied" }),
    store: { load: () => saved, save: value => { saved = value; } },
    onStreamKey: async () => assert.fail("no key without consent")
  });
  await manager.connect();
  await timers.tick();
  assert.equal(manager.status().pending, null);
  assert.match(manager.status().error, /abgelehnt/);
});
