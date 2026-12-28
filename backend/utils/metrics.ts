export interface HttpRequestMetric {
  method: string;
  path: string;
  statusCode: number;
  durationMs: number;
}

const LATENCY_BUCKETS_MS = [10, 25, 50, 100, 250, 500, 1000, 2500, 5000];

const state = {
  startedAt: Date.now(),
  requestsTotal: 0,
  errorsTotal: 0,
  clientErrorsTotal: 0,
  inFlight: 0,
  durationSumMs: 0,
  durationMaxMs: 0,
  statusCodes: {} as Record<string, number>,
  methods: {} as Record<string, number>,
  latencyBuckets: Object.fromEntries(
    LATENCY_BUCKETS_MS.map((bucket) => [String(bucket), 0])
  ) as Record<string, number>,
  latencyOverflow: 0,
  jobs: {} as Record<string, { completed: number; failed: number; queued: number }>,
};

export const incrementInFlight = () => {
  state.inFlight += 1;
};

export const decrementInFlight = () => {
  state.inFlight = Math.max(0, state.inFlight - 1);
};

export const recordHttpRequest = ({
  method,
  path,
  statusCode,
  durationMs,
}: HttpRequestMetric) => {
  state.requestsTotal += 1;
  state.durationSumMs += durationMs;
  state.durationMaxMs = Math.max(state.durationMaxMs, durationMs);
  state.methods[method] = (state.methods[method] || 0) + 1;
  state.statusCodes[String(statusCode)] =
    (state.statusCodes[String(statusCode)] || 0) + 1;

  if (statusCode >= 500) state.errorsTotal += 1;
  else if (statusCode >= 400) state.clientErrorsTotal += 1;

  const bucket = LATENCY_BUCKETS_MS.find((limit) => durationMs <= limit);
  if (bucket === undefined) state.latencyOverflow += 1;
  else state.latencyBuckets[String(bucket)] += 1;

  // Keep path cardinality small in metrics.
  if (path.startsWith('/api/')) {
    // count only aggregate status codes; no per-path map to avoid memory growth
  }
};

export const recordJob = (
  jobName: string,
  event: 'queued' | 'completed' | 'failed'
) => {
  if (!state.jobs[jobName]) {
    state.jobs[jobName] = { completed: 0, failed: 0, queued: 0 };
  }
  if (event === 'queued') state.jobs[jobName].queued += 1;
  if (event === 'completed') state.jobs[jobName].completed += 1;
  if (event === 'failed') state.jobs[jobName].failed += 1;
};

export const getMetrics = () => {
  const avgLatencyMs =
    state.requestsTotal > 0
      ? Number((state.durationSumMs / state.requestsTotal).toFixed(2))
      : 0;

  const memory = process.memoryUsage();

  return {
    uptimeSeconds: Math.floor((Date.now() - state.startedAt) / 1000),
    requests: {
      total: state.requestsTotal,
      inFlight: state.inFlight,
      errors: state.errorsTotal,
      clientErrors: state.clientErrorsTotal,
      errorRate:
        state.requestsTotal > 0
          ? Number((state.errorsTotal / state.requestsTotal).toFixed(4))
          : 0,
      byMethod: { ...state.methods },
      byStatus: { ...state.statusCodes },
    },
    latency: {
      averageMs: avgLatencyMs,
      maxMs: Number(state.durationMaxMs.toFixed(2)),
      bucketsMs: { ...state.latencyBuckets },
      overflow: state.latencyOverflow,
    },
    jobs: Object.fromEntries(
      Object.entries(state.jobs).map(([name, value]) => [name, { ...value }])
    ),
    memory: {
      rssMb: Math.round(memory.rss / 1024 / 1024),
      heapUsedMb: Math.round(memory.heapUsed / 1024 / 1024),
    },
    timestamp: new Date().toISOString(),
  };
};

export const resetMetrics = () => {
  state.startedAt = Date.now();
  state.requestsTotal = 0;
  state.errorsTotal = 0;
  state.clientErrorsTotal = 0;
  state.inFlight = 0;
  state.durationSumMs = 0;
  state.durationMaxMs = 0;
  state.statusCodes = {};
  state.methods = {};
  state.latencyBuckets = Object.fromEntries(
    LATENCY_BUCKETS_MS.map((bucket) => [String(bucket), 0])
  );
  state.latencyOverflow = 0;
  state.jobs = {};
};
