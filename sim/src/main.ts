import { AevumSim } from "./sim";

const sim = new AevumSim({
  upstream: process.env.SIM_UPSTREAM ?? "http://127.0.0.1:8555",
  port: Number(process.env.SIM_PORT ?? 8546),
  host: process.env.SIM_HOST ?? "127.0.0.1",
  virtualizeDelayMs: Number(process.env.SIM_VIRTUALIZE_MS ?? 4000),
  verifyDelayMs: Number(process.env.SIM_VERIFY_MS ?? 20000),
  blocksPerBatch: Number(process.env.SIM_BLOCKS_PER_BATCH ?? 5),
});
await sim.start();
console.log(`AevumSim on ${sim.url} -> ${sim.o.upstream} (virtualize ${sim.o.virtualizeDelayMs} ms, verify ${sim.o.verifyDelayMs} ms)`);
