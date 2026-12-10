/** Long-running fuzz driver. Usage: node tests/fuzz/run-fuzz.ts [--seconds 60] [--seed N] [--target name] */
import { parseArgs } from "node:util";
import { runFuzz, targets } from "./targets.ts";

const { values } = parseArgs({ options: { seconds: { type: "string", default: "60" }, seed: { type: "string" }, target: { type: "string" } } });
const names = values.target ? [values.target] : Object.keys(targets);
const perTarget = (Number(values.seconds) * 1000) / names.length;
let seed = values.seed ? Number(values.seed) : Date.now() >>> 0;
const summary: Record<string, number> = {};
for (const name of names) {
  if (!targets[name]) throw new Error(`unknown target ${name}`);
  const end = Date.now() + perTarget;
  let n = 0;
  const batch = name === "receiverSession" ? 50 : 5000;
  while (Date.now() < end) {
    await runFuzz(name, batch, seed++);
    n += batch;
  }
  summary[name] = n;
  console.log(`${name}: ${n} iterations, no failures`);
}
console.log(JSON.stringify({ ok: true, lastSeed: seed, iterations: summary }));
