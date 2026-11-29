const BASE_URL = process.env.BASE_URL || 'http://localhost:3000';
const CONCURRENCY = Number(process.env.CONCURRENCY || 10);
const REQUESTS_PER_ROUTE = Number(process.env.REQUESTS || 50);

const ROUTES = [
  '/',
  '/catalog?cat=1&sort=pret_asc',
  '/produs/1'
];

async function hitRoute(url) {
  const start = performance.now();
  try {
    const res = await fetch(url);
    await res.text();
    const duration = performance.now() - start;
    return { ok: res.ok, status: res.status, duration };
  } catch (err) {
    const duration = performance.now() - start;
    return { ok: false, status: 0, duration, error: err.message };
  }
}

async function runRouteTest(route) {
  const url = BASE_URL + route;
  let nextIndex = 0;
  const results = [];
  const suiteStart = performance.now();

  async function worker() {
    while (true) {
      const idx = nextIndex++;
      if (idx >= REQUESTS_PER_ROUTE) break;
      results.push(await hitRoute(url));
    }
  }

  const workers = Array.from({ length: Math.min(CONCURRENCY, REQUESTS_PER_ROUTE) }, () => worker());
  await Promise.all(workers);

  const totalTimeSec = (performance.now() - suiteStart) / 1000;
  const errors = results.filter((r) => !r.ok).length;
  const avgMs = results.reduce((sum, r) => sum + r.duration, 0) / results.length;
  const rps = results.length / totalTimeSec;

  return { route, total: results.length, avgMs, rps, errors, totalTimeSec };
}

async function main() {
  console.log(`SolarPlex Load Test -> ${BASE_URL} (concurrency=${CONCURRENCY}, requests/route=${REQUESTS_PER_ROUTE})\n`);

  const summaries = [];
  const overallStart = performance.now();

  for (const route of ROUTES) {
    const stats = await runRouteTest(route);
    summaries.push(stats);
    console.log(
      `${stats.route.padEnd(32)} | req: ${stats.total} | avg: ${stats.avgMs.toFixed(1)} ms | req/s: ${stats.rps.toFixed(1)} | errors: ${stats.errors}`
    );
  }

  const overallSec = (performance.now() - overallStart) / 1000;
  const totalRequests = summaries.reduce((s, r) => s + r.total, 0);
  const totalErrors = summaries.reduce((s, r) => s + r.errors, 0);
  const weightedAvgMs = summaries.reduce((s, r) => s + r.avgMs * r.total, 0) / totalRequests;
  const overallRps = totalRequests / overallSec;

  console.log('\n--- Rezumat Total ---');
  console.log(`Total requests : ${totalRequests}`);
  console.log(`Average time   : ${weightedAvgMs.toFixed(1)} ms`);
  console.log(`Requests/sec   : ${overallRps.toFixed(1)}`);
  console.log(`Error count    : ${totalErrors}`);
}

main().catch((err) => {
  console.error('Load test failed:', err.message);
  process.exit(1);
});
