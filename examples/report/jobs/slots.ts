// Existing application code. Generate 15-minute UTC start times, weekdays 09:00–17:00.
export function* availability(month: string) {
  yield "date,start_utc,room\n";
  const date = new Date(month + "-01T00:00:00Z");
  for (; date.toISOString().startsWith(month); date.setUTCDate(date.getUTCDate() + 1)) {
    if (date.getUTCDay() === 0 || date.getUTCDay() === 6) continue;
    const day = date.toISOString().slice(0, 10);
    let rows = "";
    for (let minute = 9 * 60; minute < 17 * 60; minute += 15) {
      const hour = String(Math.floor(minute / 60)).padStart(2, "0");
      const time = hour + ":" + String(minute % 60).padStart(2, "0");
      for (let room = 1; room <= 32; room++) rows += day + "," + time + "," + room + "\n";
    }
    yield rows;
  }
}
