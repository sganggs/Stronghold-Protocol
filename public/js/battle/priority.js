// Shared by the UI cache, checked room sets and the simulator. Keep this module free of page dependencies (Workers).
export const SIM_DATA_FILES = Object.freeze(['chess', 'enemies', 'tokens', 'stages', 'waves', 'bonds', 'items', 'garrisons', 'bands', 'effects', 'backups']);

export const simulationFirst = ([a], [b]) => Number(SIM_DATA_FILES.includes(b)) - Number(SIM_DATA_FILES.includes(a));

// Leave connections for the engine and the visible screen on HTTP/1.1. A real screen request can always
// bypass this speculative queue; data.load shares the in-flight Promise with it.
export async function warmSimulationData(data, current, concurrency = 4) {
  let next = 0;
  async function worker() {
    while (next < SIM_DATA_FILES.length && current() && data.contentId() === null) {
      const name = SIM_DATA_FILES[next++];
      if (data.status?.(name) === 'missing') await data.invalidate(name);
      else await data.load(name);
    }
  }
  await Promise.all(Array.from({ length: concurrency }, worker));
}
