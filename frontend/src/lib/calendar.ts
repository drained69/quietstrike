const stamp = (secs: number) => new Date(secs * 1000).toISOString().replace(/[-:]|\.\d{3}/g, '');

/**
 * A calendar file with alerts one day and one hour before an option expires. It is made on this device. Calendars sync
 * to other companies' servers, so it says nothing about the terms, not even whether the option is a call or a put.
 */
export function expiryReminder(id: bigint, expiry: bigint): string {
  const alarm = (trigger: string) => [
    'BEGIN:VALARM',
    'ACTION:DISPLAY',
    `DESCRIPTION:Quietstrike option #${id} expires soon`,
    `TRIGGER:${trigger}`,
    'END:VALARM',
  ];
  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Quietstrike//EN',
    'BEGIN:VEVENT',
    `UID:option-${id}-${expiry}@quietstrike`,
    `DTSTAMP:${stamp(Date.now() / 1000)}`,
    `DTSTART:${stamp(Number(expiry))}`,
    `SUMMARY:Quietstrike option #${id} expires`,
    'DESCRIPTION:Exercise or sell it before this time if it is worth anything. After it\\, it is gone.',
    ...alarm('-P1D'),
    ...alarm('-PT1H'),
    'END:VEVENT',
    'END:VCALENDAR',
    '',
  ].join('\r\n');
}

export function downloadReminder(id: bigint, expiry: bigint) {
  const url = URL.createObjectURL(new Blob([expiryReminder(id, expiry)], { type: 'text/calendar' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = `quietstrike-option-${id}.ics`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1_000);
}
