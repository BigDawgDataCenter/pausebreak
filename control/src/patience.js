// Waits for a slow helper, but never longer than `ms`: true when it answered in time. The question itself keeps running.
export async function inTime(asked, ms) {
  let t;
  const late = new Promise((done) => { t = setTimeout(() => done(false), ms); });
  try { return await Promise.race([asked.then(() => true, () => true), late]); } finally { clearTimeout(t); }
}
