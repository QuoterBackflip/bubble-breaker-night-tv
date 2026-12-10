const DEFAULT_SCHEDULE = Object.freeze({
  enabled: false,
  hour: 3,
  minute: 0,
  query: "documentary",
  sources: ["commons-cc", "internet-archive", "peertube"],
  includeShort5To20: false,
  lastRunAt: "",
  lastRunDayKey: "",
  runs: []
});

export function normalizeScheduleConfig(value = {}) {
  const hour = Number.isInteger(Number(value.hour)) ? Math.max(0, Math.min(23, Number(value.hour))) : DEFAULT_SCHEDULE.hour;
  const minute = Number.isInteger(Number(value.minute)) ? Math.max(0, Math.min(59, Number(value.minute))) : DEFAULT_SCHEDULE.minute;
  const query = typeof value.query === "string" && value.query.trim()
    ? value.query.trim().slice(0, 120)
    : DEFAULT_SCHEDULE.query;
  const allowedSources = ["commons", "commons-cc", "internet-archive", "opensource-movies", "fedflix", "prelinger", "blender-open-movies", "ccc-media", "peertube", "europeana", "loc"];
  const sources = Array.isArray(value.sources)
    ? [...new Set(value.sources.filter(s => allowedSources.includes(s)))]
    : [...DEFAULT_SCHEDULE.sources];

  const runs = Array.isArray(value.runs) ? value.runs.slice(-30) : [];
  return {
    enabled: value.enabled === true,
    hour,
    minute,
    query,
    sources: sources.length ? sources : [...DEFAULT_SCHEDULE.sources],
    includeShort5To20: value.includeShort5To20 === true,
    lastRunAt: typeof value.lastRunAt === "string" ? value.lastRunAt : "",
    lastRunDayKey: typeof value.lastRunDayKey === "string" ? value.lastRunDayKey : "",
    runs
  };
}

export function shouldTriggerScheduledRun(config, now = new Date()) {
  if (!config?.enabled) return false;
  const dayKey = now.toISOString().slice(0, 10);
  if (config.lastRunDayKey === dayKey) return false;
  const nowMinutes = now.getHours() * 60 + now.getMinutes();
  const targetMinutes = config.hour * 60 + config.minute;
  return nowMinutes >= targetMinutes;
}

export function createNightlyScheduler({
  getConfig,
  saveConfig,
  executeDiscoveryRun,
  intervalMs = 60_000
}) {
  let timer = null;
  let running = false;

  async function runOnce(trigger = "manual") {
    if (running) {
      return { started: false, reason: "already-running" };
    }
    running = true;
    const config = normalizeScheduleConfig(getConfig());
    const startedAt = new Date().toISOString();
    try {
      const summary = await executeDiscoveryRun(config, trigger);
      const finishedAt = new Date().toISOString();
      const entry = {
        startedAt,
        finishedAt,
        trigger,
        ok: true,
        stagedCount: Number(summary?.stagedCount || 0),
        skippedDuplicates: Number(summary?.skippedDuplicates || 0),
        filterStats: summary?.filterStats || {},
        sourceErrors: Array.isArray(summary?.sourceErrors) ? summary.sourceErrors : []
      };
      const updated = normalizeScheduleConfig({
        ...config,
        lastRunAt: finishedAt,
        lastRunDayKey: finishedAt.slice(0, 10),
        runs: [...config.runs, entry]
      });
      await saveConfig(updated);
      return { started: true, entry, config: updated };
    } catch (error) {
      const finishedAt = new Date().toISOString();
      const entry = {
        startedAt,
        finishedAt,
        trigger,
        ok: false,
        stagedCount: 0,
        skippedDuplicates: 0,
        filterStats: {},
        sourceErrors: [error?.message || "Hintergrund-Suchlauf fehlgeschlagen"]
      };
      const updated = normalizeScheduleConfig({
        ...config,
        lastRunAt: finishedAt,
        runs: [...config.runs, entry]
      });
      await saveConfig(updated);
      return { started: true, entry, config: updated };
    } finally {
      running = false;
    }
  }

  function start() {
    if (timer) return;
    timer = setInterval(() => {
      const cfg = normalizeScheduleConfig(getConfig());
      if (shouldTriggerScheduledRun(cfg, new Date())) {
        void runOnce("nightly-schedule");
      }
    }, intervalMs);
    if (typeof timer.unref === "function") timer.unref();
  }

  function stop() {
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
  }

  function isRunning() {
    return running;
  }

  return { start, stop, runOnce, isRunning };
}
