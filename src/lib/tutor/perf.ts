const ORDER = ["mic_stop", "stt_done", "first_token", "first_sentence", "first_audio"] as const;
type Mark = (typeof ORDER)[number];

export function mark(name: Mark) {
  performance.mark(`tutor:${name}`);
}

export function resetMarks() {
  ORDER.forEach((name) => performance.clearMarks(`tutor:${name}`));
  performance.clearMeasures();
}

export function report() {
  if (!import.meta.env.DEV) return;
  const rows: Record<string, number> = {};
  for (let i = 1; i < ORDER.length; i++) {
    const from = `tutor:${ORDER[i - 1]}`;
    const to = `tutor:${ORDER[i]}`;
    const start = performance.getEntriesByName(from, "mark").at(-1);
    const end = performance.getEntriesByName(to, "mark").at(-1);
    if (!start || !end) continue;
    const name = `${from} → ${to}`;
    performance.measure(name, from, to);
    rows[`${ORDER[i - 1]} → ${ORDER[i]}`] = Math.round(performance.getEntriesByName(name, "measure").at(-1)!.duration);
  }
  const start = performance.getEntriesByName("tutor:mic_stop", "mark").at(-1);
  const end = performance.getEntriesByName("tutor:first_audio", "mark").at(-1);
  if (start && end) {
    performance.measure("tutor:TOTAL", "tutor:mic_stop", "tutor:first_audio");
    rows.TOTAL = Math.round(performance.getEntriesByName("tutor:TOTAL", "measure").at(-1)!.duration);
  }
  console.table(rows);
}
