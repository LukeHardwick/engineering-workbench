import fs from "node:fs";
import http from "node:http";
import { Session } from "node:inspector/promises";
import path from "node:path";
import {
  extractAllJiraKeys,
  extractFirstJiraKey,
  JiraServerProvider,
  TtlCache,
} from "../dist/index.js";

const ENABLE_PROFILE = process.argv.includes("--profile");

interface BenchMetrics {
  name: string;
  iterations: number;
  wallMs: number;
  cpuUserMs: number;
  cpuSysMs: number;
  opsPerSec: number;
  heapDeltaKb: number;
  bytesPerOp: number;
  rssMb: number;
}

function forceGc(): void {
  const g = globalThis as { gc?: () => void };
  g.gc?.();
}

function runSyncBench(name: string, iterations: number, fn: () => void): BenchMetrics {
  for (let i = 0; i < Math.min(1_000, iterations); i++) fn();
  forceGc();

  const memBefore = process.memoryUsage();
  const cpuBefore = process.cpuUsage();
  const wallStart = performance.now();

  for (let i = 0; i < iterations; i++) fn();

  const wallMs = performance.now() - wallStart;
  const cpuDiff = process.cpuUsage(cpuBefore);
  const memAfter = process.memoryUsage();

  const heapDeltaBytes = Math.max(0, memAfter.heapUsed - memBefore.heapUsed);
  return {
    name,
    iterations,
    wallMs,
    cpuUserMs: cpuDiff.user / 1_000,
    cpuSysMs: cpuDiff.system / 1_000,
    opsPerSec: Math.round((iterations / wallMs) * 1_000),
    heapDeltaKb: heapDeltaBytes / 1024,
    bytesPerOp: heapDeltaBytes / iterations,
    rssMb: memAfter.rss / (1024 * 1024),
  };
}

function printTable(rows: BenchMetrics[]): void {
  const header = [
    "Benchmark".padEnd(38),
    "Wall".padStart(9),
    "CPU (u+s)".padStart(12),
    "Ops/sec".padStart(12),
    "ΔHeap".padStart(10),
    "B/op".padStart(8),
    "RSS".padStart(8),
  ].join(" | ");
  console.log(header);
  console.log("-".repeat(header.length));

  for (const r of rows) {
    const line = [
      r.name.padEnd(38),
      `${r.wallMs.toFixed(1)}ms`.padStart(9),
      `${(r.cpuUserMs + r.cpuSysMs).toFixed(1)}ms`.padStart(12),
      r.opsPerSec.toLocaleString().padStart(12),
      `${r.heapDeltaKb.toFixed(1)}KB`.padStart(10),
      `${r.bytesPerOp.toFixed(1)}`.padStart(8),
      `${r.rssMb.toFixed(1)}MB`.padStart(8),
    ].join(" | ");
    console.log(line);
  }
}

async function runBandwidthBench(): Promise<void> {
  // Simulate a realistic 40-issue Jira Server search response (~28 KB JSON)
  const fakeIssues = Array.from({ length: 40 }, (_, i) => ({
    key: `SIM-${100 + i}`,
    fields: {
      summary: `Simulation task #${i}: DDS QoS & HLA FOM synchronization check`,
      description:
        "Detailed description of federation entity state synchronization across C++, C#, and Java federates.",
      status: { name: i % 3 === 0 ? "Done" : "In Progress", statusCategory: { key: i % 3 === 0 ? "done" : "indeterminate" } },
      priority: { name: i % 4 === 0 ? "High" : "Medium" },
      issuetype: { name: i % 5 === 0 ? "Bug" : "Story" },
      assignee: { name: "morgan", displayName: "Morgan (Senior)" },
      labels: ["dds", "hla", "cpp"],
      updated: new Date().toISOString(),
    },
  }));
  const payload = JSON.stringify({ issues: fakeIssues });
  const payloadBytes = Buffer.byteLength(payload, "utf8");

  let serverHits = 0;
  let totalWireBytes = 0;

  const server = http.createServer((_req, res) => {
    serverHits++;
    totalWireBytes += payloadBytes;
    res.writeHead(200, { "Content-Type": "application/json", "Content-Length": String(payloadBytes) });
    res.end(payload);
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const address = server.address();
  if (!address || typeof address === "string") {
    server.close();
    return;
  }

  const jira = new JiraServerProvider({
    baseUrl: `http://127.0.0.1:${address.port}`,
    auth: { type: "pat", token: "bench-token" },
  });

  forceGc();
  const memBefore = process.memoryUsage();
  const cpuBefore = process.cpuUsage();
  const start = performance.now();

  // Simulate 20 concurrent/repeated calls (e.g., TreeView + Board + Hover + StatusBar)
  const totalCalls = 20;
  await Promise.all(Array.from({ length: 10 }, () => jira.listMyIssues()));
  for (let i = 0; i < 10; i++) {
    // oxlint-disable-next-line no-await-in-loop -- intentionally measuring sequential cache hits
    await jira.listMyIssues();
  }

  const wallMs = performance.now() - start;
  const cpuDiff = process.cpuUsage(cpuBefore);
  const memAfter = process.memoryUsage();

  const uncachedBytes = totalCalls * payloadBytes;
  const savedPct = ((1 - totalWireBytes / uncachedBytes) * 100).toFixed(1);

  console.log("\n=== Network Bandwidth & Cache Deduplication (Loopback Jira API) ===");
  console.log(`Logical requests:   ${totalCalls} (10 concurrent + 10 sequential)`);
  console.log(`Actual HTTP hits:   ${serverHits} (${savedPct}% bandwidth saved via TtlCache + in-flight dedupe)`);
  console.log(`Wire bytes sent:    ${(totalWireBytes / 1024).toFixed(1)} KB vs ${(uncachedBytes / 1024).toFixed(1)} KB uncached`);
  console.log(`Total wall / CPU:   ${wallMs.toFixed(2)} ms wall | ${((cpuDiff.user + cpuDiff.system) / 1_000).toFixed(2)} ms CPU`);
  console.log(`RSS after fetch:    ${(memAfter.rss / (1024 * 1024)).toFixed(1)} MB (Δheap ${((memAfter.heapUsed - memBefore.heapUsed) / 1024).toFixed(1)} KB)`);

  jira.dispose();
  await new Promise<void>((resolve) => server.close(() => resolve()));
}

function printBundleBudgets(): void {
  const distDir = path.resolve(import.meta.dirname, "../../../extensions/single-pane/dist");
  const budgets: Array<{ file: string; maxKb: number }> = [
    { file: "extension.js", maxKb: 100 },
    { file: "webview.js", maxKb: 300 }, // includes Svelte 5 + bits-ui + @floating-ui
    { file: "webview.css", maxKb: 30 },
  ];

  console.log("\n=== Extension Bundle Size Budgets ===");
  for (const b of budgets) {
    const full = path.join(distDir, b.file);
    if (!fs.existsSync(full)) continue;
    const kb = fs.statSync(full).size / 1024;
    const status = kb <= b.maxKb ? "OK" : "OVER BUDGET";
    console.log(`${b.file.padEnd(18)} ${kb.toFixed(1).padStart(7)} KB / ${b.maxKb} KB [${status}]`);
  }
}

interface CpuNode {
  id: number;
  callFrame: { functionName: string; url: string; lineNumber: number };
  hitCount?: number;
}

interface HeapNode {
  callFrame: { functionName: string; url: string; lineNumber: number };
  selfSize: number;
  children?: HeapNode[];
}

function summarizeCpuProfile(nodes: CpuNode[]): void {
  const totalHits = nodes.reduce((sum, n) => sum + (n.hitCount ?? 0), 0);
  if (totalHits === 0) return;

  const byFrame = new Map<string, number>();
  for (const n of nodes) {
    const hits = n.hitCount ?? 0;
    if (hits === 0) continue;
    const fn = n.callFrame.functionName || "(anonymous)";
    const file = n.callFrame.url ? path.basename(n.callFrame.url) : "native";
    const key = `${fn} (${file}:${n.callFrame.lineNumber + 1})`;
    byFrame.set(key, (byFrame.get(key) ?? 0) + hits);
  }

  const top = Array.from(byFrame.entries())
    .toSorted((a, b) => b[1] - a[1])
    .slice(0, 8);

  console.log("\n=== Top CPU Hotspots (V8 Sampling Profiler) ===");
  for (const [label, hits] of top) {
    const pct = ((hits / totalHits) * 100).toFixed(1).padStart(5);
    console.log(`  ${pct}%  (${String(hits).padStart(4)} samples)  ${label}`);
  }
}

function summarizeHeapProfile(root: HeapNode): void {
  const byFrame = new Map<string, number>();
  let totalBytes = 0;

  const walk = (node: HeapNode) => {
    if (node.selfSize > 0) {
      totalBytes += node.selfSize;
      const fn = node.callFrame.functionName || "(anonymous)";
      const file = node.callFrame.url ? path.basename(node.callFrame.url) : "native";
      const key = `${fn} (${file}:${node.callFrame.lineNumber + 1})`;
      byFrame.set(key, (byFrame.get(key) ?? 0) + node.selfSize);
    }
    for (const child of node.children ?? []) {
      walk(child);
    }
  };
  walk(root);

  if (totalBytes === 0) return;

  const top = Array.from(byFrame.entries())
    .toSorted((a, b) => b[1] - a[1])
    .slice(0, 8);

  console.log("\n=== Top Allocation Hotspots (V8 Heap Sampling Profiler) ===");
  for (const [label, bytes] of top) {
    const pct = ((bytes / totalBytes) * 100).toFixed(1).padStart(5);
    const kb = (bytes / 1024).toFixed(1).padStart(8);
    console.log(`  ${pct}%  (${kb} KB)  ${label}`);
  }
}

async function runSuite(): Promise<void> {
  console.log(
    `=== Engineering Workbench — CPU, Time & Allocation Benchmarks${ENABLE_PROFILE ? " [PROFILING ON]" : ""} ===\n`,
  );

  let session: Session | undefined;
  if (ENABLE_PROFILE) {
    session = new Session();
    session.connect();
    await session.post("Profiler.enable");
    await session.post("Profiler.setSamplingInterval", { interval: 100 });
    await session.post("Profiler.start");
    await session.post("HeapProfiler.enable");
    await session.post("HeapProfiler.startSampling", { samplingInterval: 4096 });
  }

  const cache = new TtlCache(250);
  cache.set("jira:detail:SIM-142", { key: "SIM-142", summary: "Fix DDS QoS" }, 60_000);

  // Pre-lowercased index (matches @team-ext/ui SearchableSelect optimization)
  const indexedOptionList = Array.from({ length: 1_000 }, (_, i) => {
    const label = `SIM-${i} — ${i % 7 === 0 ? "DDS QoS Reliability" : "HLA FOM Federation Entity"} #${i}`;
    return { value: `SIM-${i}`, label, searchKey: label.toLowerCase() };
  });

  const rows: BenchMetrics[] = [
    runSyncBench("extractFirstJiraKey (hover hit)", 100_000, () => {
      extractFirstJiraKey("// TODO(SIM-142): align DDS QoS durability");
    }),
    runSyncBench("extractFirstJiraKey (hover miss)", 100_000, () => {
      extractFirstJiraKey("constexpr double kGravityMps2 = 9.80665;");
    }),
    runSyncBench("extractAllJiraKeys (PR description)", 50_000, () => {
      extractAllJiraKeys("Fixes SIM-142, relates to SIM-158 and HLA-204 (see SIM-142)");
    }),
    runSyncBench("TtlCache.get (hot cache hit)", 200_000, () => {
      cache.get("jira:detail:SIM-142");
    }),
    runSyncBench("SearchableSelect indexed (1,000)", 5_000, () => {
      const q = "dds qos";
      const out: typeof indexedOptionList = [];
      for (const opt of indexedOptionList) {
        if (opt.searchKey.includes(q)) {
          out.push(opt);
          if (out.length >= 100) break;
        }
      }
    }),
  ];

  printTable(rows);
  await runBandwidthBench();
  printBundleBudgets();

  if (session) {
    const cpuRes = (await session.post("Profiler.stop")) as {
      profile: { nodes: CpuNode[] };
    };
    const heapRes = (await session.post("HeapProfiler.stopSampling")) as {
      profile: { head: HeapNode };
    };
    session.disconnect();

    summarizeCpuProfile(cpuRes.profile.nodes);
    summarizeHeapProfile(heapRes.profile.head);

    const outDir = path.resolve(import.meta.dirname, "../../../profiles");
    fs.mkdirSync(outDir, { recursive: true });
    const cpuPath = path.join(outDir, "bench.cpuprofile");
    const heapPath = path.join(outDir, "bench.heapprofile");
    fs.writeFileSync(cpuPath, JSON.stringify(cpuRes.profile));
    fs.writeFileSync(heapPath, JSON.stringify(heapRes.profile));

    console.log("\n=== Saved VS Code Flamegraph Profiles ===");
    console.log(`CPU Profile:  ${cpuPath}`);
    console.log(`Heap Profile: ${heapPath}`);
    console.log("Tip: Click either file in VS Code to open the interactive Flame Chart!");
  }
}

await runSuite();
