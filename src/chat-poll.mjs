import tls from "node:tls";
import { canPlay } from "./stream-logic.mjs";

export const DEFAULT_POLL_TOPICS = Object.freeze([
  "Wissenschaft & Weltraum",
  "Natur & Kultur",
  "Technik & Netzpolitik"
]);

export function sanitizeChannelName(value) {
  return String(value || "").trim().toLowerCase().replace(/^#/, "").replace(/[^a-z0-9_]/g, "").slice(0, 32);
}

export function normalizePollTopics(topics) {
  const cleaned = (Array.isArray(topics) ? topics : [])
    .map(t => String(t || "").trim().slice(0, 60))
    .filter(Boolean);
  const result = cleaned.slice(0, 3);
  while (result.length < 3) {
    result.push(DEFAULT_POLL_TOPICS[result.length]);
  }
  return result;
}

export function parseTwitchIrcPrivmsg(rawLine) {
  const line = String(rawLine || "").replace(/\r?\n$/, "");
  if (!line) return null;
  if (line.startsWith("PING")) {
    return { type: "ping", payload: line.slice(4).trim() || ":tmi.twitch.tv" };
  }
  const match = line.match(/^(?:@[^ ]+ )?:([a-z0-9_]+)![^ ]+ PRIVMSG #([a-z0-9_]+) :(.*)$/i);
  if (!match) return null;
  const user = match[1].toLowerCase();
  const channel = match[2].toLowerCase();
  const text = match[3].trim();
  const voteMatch = text.match(/^(?:!vote\s+|!thema\s+|!)?([123])(?:\b|$)/i);
  const choice = voteMatch ? Number(voteMatch[1]) : null;
  return { type: "privmsg", user, channel, text, choice };
}

/**
 * Winner may ONLY guide Discovery topic rotation or reorder ALREADY-APPROVED
 * items in the send list. Never promotes candidates or changes approval state.
 */
export function applyPollWinnerToApprovedQueue(catalog, winnerTopic) {
  const list = Array.isArray(catalog) ? catalog : [];
  const topic = String(winnerTopic || "").trim().toLowerCase();
  const approvedPlayable = list.filter(item => item?.workflowArea === "send-list" && canPlay(item));
  if (!topic || approvedPlayable.length <= 1) return approvedPlayable;

  const keywords = topic.split(/[\s,&/+-]+/).filter(w => w.length >= 3);
  const scoreTopic = (item) => {
    const haystack = [
      item.title,
      item.genre,
      item.discoveryTopic,
      ...(Array.isArray(item.categories) ? item.categories : [])
    ].join(" ").toLowerCase();
    return keywords.reduce((acc, kw) => (haystack.includes(kw) ? acc + 1 : acc), 0);
  };

  return [...approvedPlayable].sort((a, b) => scoreTopic(b) - scoreTopic(a));
}

export function createChatPollManager(options = {}) {
  const tlsConnect = options.tlsConnect || tls.connect;
  let socket = null;
  let enabled = false;
  let connected = false;
  let twitchChannel = sanitizeChannelName(process.env.TWITCH_CHAT_CHANNEL || "");
  let kickChannel = sanitizeChannelName(process.env.KICK_CHAT_CHANNEL || "");
  let topics = normalizePollTopics(options.topics || DEFAULT_POLL_TOPICS);
  let votesByUser = new Map();
  let lastError = "";
  let lineBuffer = "";

  function counts() {
    const tally = [0, 0, 0];
    for (const choice of votesByUser.values()) {
      if (choice >= 1 && choice <= 3) tally[choice - 1] += 1;
    }
    return tally;
  }

  function currentWinner() {
    const tally = counts();
    let bestIdx = 0;
    for (let i = 1; i < tally.length; i += 1) {
      if (tally[i] > tally[bestIdx]) bestIdx = i;
    }
    const total = tally.reduce((a, b) => a + b, 0);
    return {
      totalVotes: total,
      winnerIndex: total > 0 ? bestIdx : null,
      winnerTopic: total > 0 ? topics[bestIdx] : null
    };
  }

  function recordVote(user, choice) {
    if (!enabled) return false;
    const cleanUser = String(user || "").trim().toLowerCase().slice(0, 60);
    const num = Number(choice);
    if (!cleanUser || ![1, 2, 3].includes(num)) return false;
    votesByUser.set(cleanUser, num);
    return true;
  }

  function getStatus() {
    const tally = counts();
    const winner = currentWinner();
    return {
      enabled,
      connected,
      readOnlyAnonymous: true,
      twitchChannel,
      kickChannel,
      kickStatus: {
        prepared: true,
        active: false,
        note: "Kick-Chat-Adapter ist vorbereitet und standardmäßig deaktiviert."
      },
      topics: topics.map((label, idx) => ({
        index: idx + 1,
        label,
        votes: tally[idx]
      })),
      totalVotes: winner.totalVotes,
      winnerIndex: winner.winnerIndex,
      winnerTopic: winner.winnerTopic,
      lastError
    };
  }

  function stop() {
    enabled = false;
    connected = false;
    lineBuffer = "";
    if (socket) {
      try { socket.destroy(); } catch {}
      socket = null;
    }
    return getStatus();
  }

  function start(config = {}) {
    stop();
    topics = normalizePollTopics(config.topics || topics);
    votesByUser = new Map();
    if (typeof config.twitchChannel === "string") {
      twitchChannel = sanitizeChannelName(config.twitchChannel);
    }
    if (typeof config.kickChannel === "string") {
      kickChannel = sanitizeChannelName(config.kickChannel);
    }
    enabled = true;
    lastError = "";

    // Only open anonymous read-only TLS IRC when explicitly requested with a channel and not offline-only.
    if (twitchChannel && config.connectIrc !== false) {
      try {
        const nick = `justinfan${Math.floor(10000 + Math.random() * 89000)}`;
        const client = tlsConnect({ host: "irc.chat.twitch.tv", port: 6697, servername: "irc.chat.twitch.tv" }, () => {
          connected = true;
          client.write("PASS SCHMOOPIIE\r\n");
          client.write(`NICK ${nick}\r\n`);
          client.write(`JOIN #${twitchChannel}\r\n`);
        });
        client.setEncoding("utf8");
        client.on("data", chunk => {
          lineBuffer += chunk;
          const parts = lineBuffer.split("\r\n");
          lineBuffer = parts.pop() || "";
          for (const raw of parts) {
            const parsed = parseTwitchIrcPrivmsg(raw);
            if (!parsed) continue;
            if (parsed.type === "ping") {
              client.write(`PONG ${parsed.payload}\r\n`);
            } else if (parsed.type === "privmsg" && parsed.choice) {
              recordVote(parsed.user, parsed.choice);
            }
          }
        });
        client.on("error", err => {
          connected = false;
          lastError = err?.message || "Twitch IRC Verbindungsfehler";
        });
        client.on("close", () => {
          connected = false;
        });
        socket = client;
      } catch (err) {
        connected = false;
        lastError = err?.message || "Twitch IRC Start fehlgeschlagen";
      }
    }

    return getStatus();
  }

  return {
    getStatus,
    start,
    stop,
    recordVote,
    applyWinnerToApprovedQueue: (catalog) => {
      const winner = currentWinner();
      return applyPollWinnerToApprovedQueue(catalog, winner.winnerTopic);
    }
  };
}
