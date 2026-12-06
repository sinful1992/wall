// Task 233: calendar event notes — DESCRIPTION cleaned into short, readable plain text.
// Shapes copied from the real feeds (Teams/Meet invites, Outlook signatures, Gmail auto-events), text made up.
import { describe, it, expect } from 'vitest';
import { cleanNotes, eventsFromIcs, createCalendarSource } from '../src/calendar.js';
import { normalise } from '../src/config.js';
import { mockEvents } from '../src/mock.js';

const TEAMS = [
  '',
  '_'.repeat(80),
  'Microsoft Teams meeting',
  'Join on your computer, mobile app or room device',
  'Click here to join the meeting<https://teams.microsoft.com/l/meetup-join/19%3ameeting_ABC%40thread.v2/0?context=x>',
  'Meeting ID: 123 456 789 012',
  'Passcode: bdKXWW',
  'Download Teams<https://www.microsoft.com/en-us/microsoft-teams/download-app> | Join on the web<https://www.microsoft.com/microsoft-teams/join-a-meeting>',
  'Learn More<https://aka.ms/JoinTeamsMeeting> | Meeting options<https://teams.microsoft.com/meetingOptions/?organizerId=1>',
  '_'.repeat(80),
  ''
].join('\n');

const TEAMS_SHORT = [
  '',
  '_'.repeat(80),
  'Microsoft Teams Need help?<https://aka.ms/JoinTeamsMeeting?omkt=en-GB>',
  'Join the meeting now<https://teams.microsoft.com/l/meetup-join/19%3ameeting_X>',
  'Meeting ID: 987 654 321 000 1',
  'Passcode: vt2mn3nV',
  '_'.repeat(32),
  'For organisers: Meeting options<https://teams.microsoft.com/meetingOptions/?organizerId=2>',
  '_'.repeat(80),
  ' '
].join('\n');

const DISCLAIMER =
  '\n\nThis transmission contains information which may be confidential and which may also be privileged. It is intended for the named addressee only. ' +
  'If you have received this transmission in error please contact the sender.\n\n\n\n' +
  'Acme Widgets is Registered in England No 1234567 Reg Office 1 Some Road, Town AB1 2CD\n';

const MEET =
  'Join with Google Meet: https://meet.google.com/abc-defg-hij\nOr dial: (GB) +44 20 0000 0000 PIN: 123#\n' +
  'More phone numbers: https://tel.meet/abc-defg-hij?pin=1\n\nLearn more about Meet at: https://support.google.com/a/users/answer/9282720';

describe('cleanNotes', () => {
  it('keeps a short family note as it is', () => {
    const note = 'Easter disco for the children after school. £3.00 per child.';
    expect(cleanNotes(note)).toBe(note);
  });

  it('gives undefined for nothing, null, whitespace and NBSP-only notes', () => {
    for (const raw of [undefined, null, '', ' ', '\n\n \t', '  ', { val: '  ' }]) expect(cleanNotes(raw)).toBeUndefined();
  });

  it('reads node-ical object values ({ val })', () => {
    expect(cleanNotes({ params: {}, val: 'Bring PE kit' })).toBe('Bring PE kit');
  });

  it('drops a Teams invite completely when it is the whole note', () => {
    expect(cleanNotes(TEAMS)).toBeUndefined();
    expect(cleanNotes(TEAMS_SHORT)).toBeUndefined();
  });

  it('drops Teams join lines and the e-mail footer but keeps the letter above them', () => {
    const letter = 'Good afternoon,\n\nPlease join the review on Thursday.\n\nKind regards\n\nPat';
    expect(cleanNotes(`${letter}\n${TEAMS_SHORT}${DISCLAIMER}`)).toBe(letter);
    expect(cleanNotes(`${TEAMS}${DISCLAIMER}`)).toBeUndefined();
  });

  it('drops a Google Meet block and keeps the text before it', () => {
    expect(cleanNotes(MEET)).toBeUndefined();
    expect(cleanNotes(`Consultation call, 30 minutes.\n\n\n${MEET}`)).toBe('Consultation call, 30 minutes.');
  });

  it("drops Google's auto-text notes", () => {
    for (const raw of [
      'This is an event reminder',
      'This event was created from a message.',
      'To see detailed information for automatically created events like this one, use the official Google Calendar app. https://g.co/calendar\n\nThis event was created from an email you received in Gmail. https://mail.google.com/mail?extsrc=cal'
    ])
      expect(cleanNotes(raw)).toBeUndefined();
    expect(cleanNotes('Pay for the trip\n\nThis is an event reminder')).toBe('Pay for the trip');
  });

  it('drops dividers of _, -, =, dots and Google -::~:~:: lines', () => {
    const raw = `Top\n-------------------------------------\nMiddle\n${'.'.repeat(120)}\n=========\n-::~:~::~:~:~:~:~::~:~::-\nEnd`;
    expect(cleanNotes(raw)).toBe('Top\nMiddle\nEnd');
  });

  it('keeps short dashes and bullet-like lines that are real text', () => {
    expect(cleanNotes('- bring coats\n-- 2 forms\n-Vibe, mod')).toBe('- bring coats\n-- 2 forms\n-Vibe, mod');
  });

  it('keeps Outlook link labels, drops the <url> and [cid:] images', () => {
    expect(cleanNotes('e: someone@example.com<mailto:someone@example.com>\nw: www.example.com<http://www.example.com>\n[cid:image001.jpg@01D8]\nt: 0123')).toBe(
      'e: someone@example.com\nw: www.example.com\n\nt: 0123'
    );
  });

  it('shortens long URLs to host/… and leaves short ones whole', () => {
    expect(cleanNotes('Book: https://calendly.com/reschedulings/00000000-0000-4000-8000-000000000000')).toBe('Book: calendly.com/…');
    expect(cleanNotes('See https://example.com/a')).toBe('See https://example.com/a');
  });

  it('writes "For: A|B" as "For: A, B"', () => {
    expect(cleanNotes('Non-uniform day\nFor: Sam|Ella')).toBe('Non-uniform day\nFor: Sam, Ella');
    expect(cleanNotes('For: |Ella|')).toBe('For: Ella');
  });

  it('keeps ordinary lines that start like invite lines when the note has no meeting', () => {
    for (const note of ['PIN: 4321 for the key safe', 'Learn more about the trip on the school site', 'Or dial the office if late', 'Password: kitchen123', 'Join the meeting at the school gate', 'Meeting ID: room 4'])
      expect(cleanNotes(note)).toBe(note);
    // the same words inside an invite still go
    expect(cleanNotes('Bring ID\nJoin Zoom Meeting\nMeeting ID: 123 456\nPasscode: abc\nPIN: 99')).toBe('Bring ID');
    expect(cleanNotes('Bring ID\nhttps://zoom.us/j/123\nPassword: abc')).toBe('Bring ID');
  });

  it('plain text with < > is not taken for HTML', () => {
    expect(cleanNotes('Bring <a lot of> snacks')).toBe('Bring <a lot of> snacks');
    expect(cleanNotes('<i> is for ice cream, <b> for bread')).toBe('<i> is for ice cream, <b> for bread');
    expect(cleanNotes('Tom &amp; Jerry<br>night')).toBe('Tom & Jerry\nnight');
  });

  it('a lone surrogate entity stays as text', () => {
    expect(cleanNotes('a &#55357; b<br>')).toBe('a &#55357; b');
    expect(cleanNotes('x &#xD83D; y &#x1F600;<br>')).toBe('x &#xD83D; y 😀');
  });

  it('turns HTML notes into text', () => {
    const html = '<p>Bring &amp; share&nbsp;lunch</p><ul><li>plates</li><li>cups</li></ul>Ask <a href="https://example.com/x">Sam</a> or <a href="https://example.com/y"></a><br>caf&#233; &#x1F600; &bogus; &#99999999;';
    expect(cleanNotes(html)).toBe('Bring & share lunch\n• plates\n• cups\nAsk Sam or https://example.com/y\ncafé 😀 &bogus; &#99999999;');
  });

  it('does not treat a < or & in plain text as HTML', () => {
    expect(cleanNotes('Ages 3 < 5 & up')).toBe('Ages 3 < 5 & up');
  });

  it('collapses blank runs, trims line ends and CRLF', () => {
    expect(cleanNotes('  a  \r\n\r\n\r\n\r\nb\t\r\nc  ')).toBe('a\n\nb\nc');
  });

  it('caps at 1500 chars on a word boundary with …', () => {
    const out = cleanNotes('word '.repeat(600));
    expect(out.length).toBeLessThanOrEqual(1501);
    expect(out.endsWith('word…')).toBe(true);
    const noSpaces = cleanNotes('x'.repeat(3000));
    expect(noSpaces).toBe(`${'x'.repeat(1500)}…`);
    expect(cleanNotes('y'.repeat(1500))).toBe('y'.repeat(1500));
  });
});

describe('eventsFromIcs notes', () => {
  const from = new Date('2026-12-06T00:00:00Z');
  const to = new Date('2026-12-14T00:00:00Z');

  it('adds notes to timed and all-day events and omits the key when there are none', () => {
    const data = {
      a: { type: 'VEVENT', uid: 'a', summary: 'Disco', start: new Date('2026-12-08T15:00:00Z'), end: new Date('2026-12-08T16:00:00Z'), description: '£3 per child' },
      b: { type: 'VEVENT', uid: 'b', datetype: 'date', summary: 'Trip', start: new Date(2026, 11, 9), end: new Date(2026, 11, 10), description: { val: 'Packed lunch' } },
      c: { type: 'VEVENT', uid: 'c', summary: 'Call', start: new Date('2026-12-08T10:00:00Z'), end: new Date('2026-12-08T10:30:00Z'), description: MEET },
      d: { type: 'VEVENT', uid: 'd', summary: 'Plain', start: new Date('2026-12-08T11:00:00Z'), end: new Date('2026-12-08T11:30:00Z') }
    };
    const byTitle = Object.fromEntries(eventsFromIcs(data, 'p', from, to).map((e) => [e.title, e]));
    expect(byTitle.Disco.notes).toBe('£3 per child');
    expect(byTitle.Trip.allDay).toBe(true);
    expect(byTitle.Trip.notes).toBe('Packed lunch');
    expect('notes' in byTitle.Call).toBe(false);
    expect('notes' in byTitle.Plain).toBe(false);
  });
});

describe('mock events carry notes for the UIs', () => {
  it('has a short Today note, a long Today note with a URL, and an all-day note', () => {
    const now = new Date('2026-12-06T09:00:00Z');
    const ev = mockEvents(now, 'Europe/London');
    const noted = ev.filter((e) => e.notes);
    expect(noted.length).toBeGreaterThanOrEqual(3);
    const today = '2026-12-06';
    const todayNoted = noted.filter((e) => !e.allDay && e.start.startsWith(today));
    expect(todayNoted.some((e) => !e.notes.includes('\n'))).toBe(true);
    expect(todayNoted.some((e) => e.notes.split('\n').length >= 6 && /https?:\/\//.test(e.notes))).toBe(true);
    expect(noted.some((e) => e.allDay)).toBe(true);
    for (const e of ev) if ('notes' in e) expect(e.notes.trim()).not.toBe('');
  });
});

describe('notes: false per person keeps their notes off the wall', () => {
  const ics = [
    'BEGIN:VCALENDAR',
    'BEGIN:VEVENT',
    'UID:n1',
    'DTSTART:20261208T090000Z',
    'DTEND:20261208T100000Z',
    'SUMMARY:Appointment',
    'DESCRIPTION:Private letter text',
    'END:VEVENT',
    'END:VCALENDAR'
  ].join('\r\n');
  const fetchImpl = async () => ({ ok: true, text: async () => ics });
  const now = new Date('2026-12-07T12:00:00Z');

  it('drops notes for a person with showNotes false and keeps them for the others', async () => {
    const load = createCalendarSource({
      people: [
        { id: 'g', name: 'G', calendars: ['u'], showNotes: false },
        { id: null, name: 'Family', calendars: ['u'], showNotes: true },
        { id: 'old', name: 'Old', calendars: ['u'] } // field missing = shown
      ],
      fetchImpl
    });
    const { events } = await load(now);
    const by = Object.fromEntries(events.map((e) => [String(e.person), e]));
    expect('notes' in by.g).toBe(false);
    expect(by.g.title).toBe('Appointment');
    expect(by.null.notes).toBe('Private letter text');
    expect(by.old.notes).toBe('Private letter text');
  });

  it('config: people[].notes and everyone.notes become showNotes (default true), never sent to the page', () => {
    const cfg = normalise({
      deviceToken: 'x'.repeat(20),
      everyone: { notes: false },
      people: [
        { id: 'a', name: 'A', color: '#112233', notes: false },
        { id: 'b', name: 'B', color: '#112233' },
        { id: 'c', name: 'C', color: '#112233', notes: 'no' }
      ]
    }, {});
    expect(cfg.everyone.showNotes).toBe(false);
    expect(cfg.people.map((p) => p.showNotes)).toEqual([false, true, true]);
    expect(normalise({ deviceToken: 'x'.repeat(20) }, {}).everyone.showNotes).toBe(true);
  });
});
