// Twitch-Kontoverknüpfung per OAuth „Device Code Flow“ (öffentlicher Client, kein Client-Secret).
// Ablauf: Code anfordern → Nutzer bestätigt auf twitch.tv/activate → Token abholen →
// Streamschlüssel über die Helix-API lesen. Nur Scope channel:read:stream_key.
export const TWITCH_SCOPES = ["channel:read:stream_key"];
const AUTH_BASE = "https://id.twitch.tv/oauth2";
const HELIX_BASE = "https://api.twitch.tv/helix";

export function normalizeTwitchClientId(value) {
  const text = String(value ?? "").trim();
  if (!text) return "";
  if (!/^[a-z0-9]{20,40}$/i.test(text)) throw new Error("Die Twitch Client-ID sieht ungültig aus (20–40 Buchstaben und Ziffern).");
  return text;
}

async function postForm(fetchImpl, url, params) {
  const response = await fetchImpl(url, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
    body: new URLSearchParams(params).toString(),
    signal: AbortSignal.timeout(15_000)
  });
  const body = await response.json().catch(() => ({}));
  return { status: response.status, ok: response.ok, body };
}

async function getHelix(fetchImpl, path, clientId, accessToken) {
  const response = await fetchImpl(`${HELIX_BASE}/${path}`, {
    headers: { "Client-Id": clientId, Authorization: `Bearer ${accessToken}`, Accept: "application/json" },
    signal: AbortSignal.timeout(15_000)
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error(twitchErrorText(response.status, body)), { status: response.status });
  return body;
}

function twitchErrorText(status, body) {
  const message = String(body?.message || body?.error || "").slice(0, 200);
  return `Twitch antwortet mit ${status}${message ? `: ${message}` : ""}`;
}

/** Ordnet eine Antwort beim Abholen des Tokens ein. */
export function classifyTokenPoll({ status, ok, body }) {
  if (ok && body?.access_token) return { state: "ok" };
  const message = String(body?.message || body?.error || "").toLowerCase();
  if (message.includes("authorization_pending")) return { state: "pending" };
  if (message.includes("slow_down")) return { state: "slow_down" };
  if (message.includes("access_denied") || message.includes("denied")) return { state: "denied" };
  if (message.includes("expired") || message.includes("invalid device code")) return { state: "expired" };
  return { state: "error", message: twitchErrorText(status, body) };
}

export async function startDeviceFlow(clientId, fetchImpl = fetch) {
  const result = await postForm(fetchImpl, `${AUTH_BASE}/device`, { client_id: clientId, scopes: TWITCH_SCOPES.join(" ") });
  if (!result.ok || !result.body?.device_code) {
    throw new Error(`Twitch-Anmeldung konnte nicht starten. ${twitchErrorText(result.status, result.body)}. Ist die Client-ID als „Öffentlich“ registriert?`);
  }
  const { device_code, user_code, verification_uri, expires_in, interval } = result.body;
  return { deviceCode: device_code, userCode: user_code, verificationUri: verification_uri, expiresIn: Number(expires_in) || 1800, interval: Math.max(1, Number(interval) || 5) };
}

export async function pollDeviceToken(clientId, deviceCode, fetchImpl = fetch) {
  const result = await postForm(fetchImpl, `${AUTH_BASE}/token`, {
    client_id: clientId, device_code: deviceCode, scopes: TWITCH_SCOPES.join(" "),
    grant_type: "urn:ietf:params:oauth:grant-type:device_code"
  });
  const verdict = classifyTokenPoll(result);
  return verdict.state === "ok" ? { state: "ok", token: tokenFromBody(result.body) } : verdict;
}

export async function refreshAccessToken(clientId, refreshToken, fetchImpl = fetch) {
  const result = await postForm(fetchImpl, `${AUTH_BASE}/token`, { client_id: clientId, grant_type: "refresh_token", refresh_token: refreshToken });
  if (!result.ok || !result.body?.access_token) throw new Error(`Twitch-Verbindung abgelaufen. Bitte neu verbinden. (${twitchErrorText(result.status, result.body)})`);
  return tokenFromBody(result.body);
}

export async function revokeToken(clientId, token, fetchImpl = fetch) {
  if (!token) return;
  await postForm(fetchImpl, `${AUTH_BASE}/revoke`, { client_id: clientId, token }).catch(() => {});
}

function tokenFromBody(body) {
  return { accessToken: String(body.access_token), refreshToken: String(body.refresh_token || ""), expiresIn: Number(body.expires_in) || 0 };
}

export async function fetchTwitchUser(clientId, accessToken, fetchImpl = fetch) {
  const body = await getHelix(fetchImpl, "users", clientId, accessToken);
  const user = body?.data?.[0];
  if (!user?.id) throw new Error("Twitch hat kein Benutzerkonto zurückgegeben.");
  return { id: String(user.id), login: String(user.login || ""), displayName: String(user.display_name || user.login || "") };
}

export async function fetchStreamKey(clientId, accessToken, broadcasterId, fetchImpl = fetch) {
  const body = await getHelix(fetchImpl, `streams/key?broadcaster_id=${encodeURIComponent(broadcasterId)}`, clientId, accessToken);
  const key = body?.data?.[0]?.stream_key;
  if (!key) throw new Error("Twitch hat keinen Streamschlüssel geliefert.");
  return String(key);
}

/**
 * Verwaltet Verbindung, Polling und Token-Erneuerung.
 * store: { load(): account|null, save(account|null) }, onStreamKey(key, account): übernimmt den Schlüssel.
 */
export function createTwitchAuthManager({ fetchImpl = fetch, store, onStreamKey, onDisconnect, now = () => Date.now(), setTimer = setTimeout, clearTimer = clearTimeout }) {
  let account = store.load() || null; // { clientId, accessToken, refreshToken, userId, login, displayName, linkedAt }
  let clientId = account?.clientId || "";
  let flow = null; // { deviceCode, userCode, verificationUri, expiresAt, interval, timer }
  let lastError = "";

  function status() {
    return {
      clientId,
      linked: Boolean(account?.refreshToken),
      login: account?.login || "", displayName: account?.displayName || "",
      pending: flow ? { userCode: flow.userCode, verificationUri: flow.verificationUri, expiresAt: new Date(flow.expiresAt).toISOString() } : null,
      error: lastError
    };
  }

  function cancelFlow() {
    if (flow?.timer) clearTimer(flow.timer);
    flow = null;
  }

  async function completeLink(token) {
    const user = await fetchTwitchUser(clientId, token.accessToken, fetchImpl);
    const key = await fetchStreamKey(clientId, token.accessToken, user.id, fetchImpl);
    account = { clientId, accessToken: token.accessToken, refreshToken: token.refreshToken, userId: user.id, login: user.login, displayName: user.displayName, linkedAt: new Date(now()).toISOString() };
    store.save(account);
    await onStreamKey(key, account);
  }

  function schedulePoll(current) {
    current.timer = setTimer(async () => {
      if (flow !== current) return;
      if (now() > current.expiresAt) { cancelFlow(); lastError = "Der Code ist abgelaufen. Bitte erneut verbinden."; return; }
      try {
        const result = await pollDeviceToken(clientId, current.deviceCode, fetchImpl);
        if (flow !== current) return;
        if (result.state === "ok") { cancelFlow(); await completeLink(result.token); lastError = ""; return; }
        if (result.state === "pending") return schedulePoll(current);
        if (result.state === "slow_down") { current.interval += 5; return schedulePoll(current); }
        cancelFlow();
        lastError = result.state === "denied" ? "Die Verbindung wurde auf Twitch abgelehnt." : result.state === "expired" ? "Der Code ist abgelaufen. Bitte erneut verbinden." : result.message;
      } catch (error) {
        if (flow === current) cancelFlow();
        lastError = error.message;
      }
    }, current.interval * 1000);
  }

  return {
    status,
    async setClientId(value) {
      const next = normalizeTwitchClientId(value);
      if (next !== clientId && account) await this.disconnect();
      clientId = next;
      store.save(account ? { ...account, clientId } : (clientId ? { clientId } : null));
      return status();
    },
    async connect() {
      if (!clientId) throw Object.assign(new Error("Trage zuerst die Client-ID deiner Twitch-Anwendung ein."), { statusCode: 400 });
      cancelFlow();
      lastError = "";
      const started = await startDeviceFlow(clientId, fetchImpl);
      flow = { ...started, expiresAt: now() + started.expiresIn * 1000, timer: null };
      schedulePoll(flow);
      return status();
    },
    cancel() { cancelFlow(); return status(); },
    async disconnect() {
      cancelFlow();
      if (account?.accessToken) await revokeToken(clientId, account.accessToken, fetchImpl);
      account = null;
      store.save(clientId ? { clientId } : null);
      lastError = "";
      await onDisconnect?.();
      return status();
    },
    /** Vor „Live gehen“: Token erneuern und aktuellen Streamschlüssel holen. Fehler bleiben nicht fatal. */
    async refreshStreamKey() {
      if (!account?.refreshToken) return null;
      const token = await refreshAccessToken(clientId, account.refreshToken, fetchImpl);
      account = { ...account, accessToken: token.accessToken, refreshToken: token.refreshToken || account.refreshToken };
      store.save(account);
      const key = await fetchStreamKey(clientId, token.accessToken, account.userId, fetchImpl);
      await onStreamKey(key, account);
      return key;
    }
  };
}
