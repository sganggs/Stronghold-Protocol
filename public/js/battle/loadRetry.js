// Retry only reads, never plugin installation, battle construction or simulation steps.
const BACKOFF_MS = [250, 750];
const READ_MS = 6000;

export async function retryRead(read) {
  for (let attempt = 0; ; attempt++) {
    const controller = new AbortController();
    let timer;
    try {
      // import() cannot be aborted. A late resolution must not win a later attempt.
      const timeout = new Promise((_, reject) => {
        timer = setTimeout(() => {
          reject(new Error('simulation resource load timed out'));
          controller.abort();
        }, READ_MS);
      });
      return await Promise.race([read(attempt, controller.signal), timeout]);
    } catch (err) {
      if (attempt >= BACKOFF_MS.length) throw err;
    } finally {
      clearTimeout(timer);
    }
    await new Promise(resolve => setTimeout(resolve, BACKOFF_MS[attempt]));
  }
}
