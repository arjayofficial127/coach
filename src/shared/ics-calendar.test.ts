import { afterAll, describe, expect, it } from "vitest";
import { parseIcs } from "./ics-calendar";

// Pin the machine zone so expectations do not depend on where the tests run. Singapore is UTC+8
// all year; Node honours runtime TZ changes, and the reader only touches Date inside calls.
const previousTz = process.env.TZ;
process.env.TZ = "Asia/Singapore";
afterAll(() => {
  if (previousTz === undefined) Reflect.deleteProperty(process.env, "TZ");
  else process.env.TZ = previousTz;
});

function ics(...blocks: string[][]): string {
  return ["BEGIN:VCALENDAR", "VERSION:2.0", ...blocks.flat(), "END:VCALENDAR"].join("\r\n");
}

function vevent(...lines: string[]): string[] {
  return ["BEGIN:VEVENT", ...lines, "END:VEVENT"];
}

function times(events: ReturnType<typeof parseIcs>): string[] {
  return events.map((item) => `${item.date} ${item.start ?? "all-day"}`);
}

const calendar = [
  "BEGIN:VCALENDAR",
  "BEGIN:VEVENT",
  "UID:one",
  "DTSTART:20261211T110000",
  "DTEND:20261211T113000",
  "SUMMARY:Project check-in",
  "LOCATION:Teams\\, room 2",
  "END:VEVENT",
  "BEGIN:VEVENT",
  "UID:standup",
  "DTSTART:20261201T093000",
  "DTEND:20261201T094500",
  "RRULE:FREQ=WEEKLY;BYDAY=MO,WE,FR",
  "SUMMARY:Stand",
  "  up",
  "END:VEVENT",
  "BEGIN:VEVENT",
  "UID:allday",
  "DTSTART;VALUE=DATE:20261212",
  "SUMMARY:Day off",
  "END:VEVENT",
  "BEGIN:VEVENT",
  "UID:gone",
  "DTSTART:20261211T150000",
  "STATUS:CANCELLED",
  "SUMMARY:Cancelled",
  "END:VEVENT",
  "BEGIN:VEVENT",
  "UID:old",
  "DTSTART:20261101T150000",
  "SUMMARY:Last month",
  "END:VEVENT",
  "END:VCALENDAR",
].join("\r\n");

describe("calendar file reader", () => {
  const events = parseIcs(calendar, "2026-12-11", 7);

  it("reads single, repeating and all-day events in the window", () => {
    expect(events.filter((item) => item.date === "2026-12-11").map((item) => item.title)).toEqual([
      "Stand up",
      "Project check-in",
    ]);
    expect(events.find((item) => item.title === "Project check-in")).toMatchObject({
      start: "11:00",
      end: "11:30",
      location: "Teams, room 2",
    });
    expect(events.find((item) => item.title === "Day off")).toMatchObject({
      date: "2026-12-12",
      start: undefined,
    });
  });

  it("repeats weekly on the listed days only", () => {
    expect(events.filter((item) => item.title === "Stand up").map((item) => item.date)).toEqual([
      "2026-12-11",
      "2026-12-14",
      "2026-12-16",
    ]);
  });

  it("skips cancelled and out-of-window events", () => {
    expect(events.some((item) => item.title === "Cancelled")).toBe(false);
    expect(events.some((item) => item.title === "Last month")).toBe(false);
  });

  it("gives every occurrence a unique, stable id", () => {
    const ids = events.map((item) => item.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(parseIcs(calendar, "2026-12-11", 7).map((item) => item.id)).toEqual(ids);
    expect(events.find((item) => item.title === "Project check-in")?.id).toBe(
      "one@2026-12-11T03:00:00.000Z",
    );
  });
});

describe("time zones", () => {
  const single = (start: string, end?: string, extra: string[] = []) =>
    parseIcs(
      ics(
        ...(extra.length ? [extra] : []),
        vevent("UID:tz", start, ...(end ? [end] : []), "SUMMARY:Call"),
      ),
      "2026-12-11",
      7,
    );

  it("converts a TZID wall time to the local clock", () => {
    expect(
      single(
        "DTSTART;TZID=America/Los_Angeles:20261211T090000",
        "DTEND;TZID=America/Los_Angeles:20261211T100000",
      ),
    ).toMatchObject([{ date: "2026-12-12", start: "01:00", end: "02:00" }]);
  });

  it("strips quotes and vendor prefixes from TZID", () => {
    expect(
      times(single('DTSTART;TZID="/mozilla.org/20050126_1/America/Los_Angeles":20261211T090000')),
    ).toEqual(["2026-12-12 01:00"]);
  });

  it("understands common Windows zone names", () => {
    expect(times(single('DTSTART;TZID="Pacific Standard Time":20261211T090000'))).toEqual([
      "2026-12-12 01:00",
    ]);
    expect(times(single("DTSTART;TZID=Eastern Standard Time:20261211T090000"))).toEqual([
      "2026-12-11 22:00",
    ]);
    expect(times(single("DTSTART;TZID=India Standard Time:20261211T090000"))).toEqual([
      "2026-12-11 11:30",
    ]);
    expect(times(single("DTSTART;TZID=W. Europe Standard Time:20261211T090000"))).toEqual([
      "2026-12-11 16:00",
    ]);
  });

  it("falls back to the file's VTIMEZONE rules for unknown zone names", () => {
    const zone = [
      "BEGIN:VTIMEZONE",
      'TZID:"(UTC-08:00) Pacific Time (US & Canada)"',
      "BEGIN:STANDARD",
      "DTSTART:16010101T020000",
      "TZOFFSETFROM:-0700",
      "TZOFFSETTO:-0800",
      "RRULE:FREQ=YEARLY;BYDAY=1SU;BYMONTH=11",
      "END:STANDARD",
      "BEGIN:DAYLIGHT",
      "DTSTART:16010101T020000",
      "TZOFFSETFROM:-0800",
      "TZOFFSETTO:-0700",
      "RRULE:FREQ=YEARLY;BYDAY=2SU;BYMONTH=3",
      "END:DAYLIGHT",
      "END:VTIMEZONE",
    ];
    const tzid = 'TZID="(UTC-08:00) Pacific Time (US & Canada)"';
    const file = ics(
      zone,
      vevent("UID:winter", `DTSTART;${tzid}:20261211T090000`, "SUMMARY:Winter"),
      vevent("UID:summer", `DTSTART;${tzid}:20260710T090000`, "SUMMARY:Summer"),
    );
    expect(times(parseIcs(file, "2026-12-11", 7))).toEqual(["2026-12-12 01:00"]);
    expect(times(parseIcs(file, "2026-07-10", 7))).toEqual(["2026-07-11 00:00"]);
  });

  it("applies negative BYDAY rules in VTIMEZONE blocks", () => {
    const file = ics(
      [
        "BEGIN:VTIMEZONE",
        "TZID:Contoso Central Europe",
        "BEGIN:STANDARD",
        "DTSTART:16010101T030000",
        "TZOFFSETFROM:+0200",
        "TZOFFSETTO:+0100",
        "RRULE:FREQ=YEARLY;BYDAY=-1SU;BYMONTH=10",
        "END:STANDARD",
        "BEGIN:DAYLIGHT",
        "DTSTART:16010101T020000",
        "TZOFFSETFROM:+0100",
        "TZOFFSETTO:+0200",
        "RRULE:FREQ=YEARLY;BYDAY=-1SU;BYMONTH=3",
        "END:DAYLIGHT",
        "END:VTIMEZONE",
      ],
      vevent("UID:before", "DTSTART;TZID=Contoso Central Europe:20260327T090000", "SUMMARY:A"),
      vevent("UID:after", "DTSTART;TZID=Contoso Central Europe:20260330T090000", "SUMMARY:B"),
    );
    expect(times(parseIcs(file, "2026-03-27", 7))).toEqual([
      "2026-03-27 16:00",
      "2026-03-30 15:00",
    ]);
  });

  it("uses a single-component VTIMEZONE as a fixed offset", () => {
    const zone = [
      "BEGIN:VTIMEZONE",
      "TZID:Customized Time Zone",
      "BEGIN:STANDARD",
      "DTSTART:16010101T000000",
      "TZOFFSETFROM:+0530",
      "TZOFFSETTO:+0530",
      "END:STANDARD",
      "END:VTIMEZONE",
    ];
    expect(
      times(single("DTSTART;TZID=Customized Time Zone:20261211T090000", undefined, zone)),
    ).toEqual(["2026-12-11 11:30"]);
  });

  it("keeps an unknown zone on the local clock instead of dropping it", () => {
    expect(times(single("DTSTART;TZID=Nowhere Standard Time:20261211T090000"))).toEqual([
      "2026-12-11 09:00",
    ]);
  });

  it("reads UTC and floating times", () => {
    expect(times(single("DTSTART:20261211T200000Z"))).toEqual(["2026-12-12 04:00"]);
    expect(times(single("DTSTART:20261211T090000"))).toEqual(["2026-12-11 09:00"]);
  });

  it("resolves DST gaps forward and overlaps to the first instance", () => {
    const at = (value: string, fromDay: string) =>
      times(
        parseIcs(
          ics(vevent("UID:x", `DTSTART;TZID=America/Los_Angeles:${value}`, "SUMMARY:X")),
          fromDay,
          3,
        ),
      );
    expect(at("20260308T023000", "2026-03-08")).toEqual(["2026-03-08 18:30"]);
    expect(at("20261101T013000", "2026-11-01")).toEqual(["2026-11-01 16:30"]);
  });
});

describe("repeats", () => {
  const daily = (rrule: string, ...extra: string[]) =>
    parseIcs(
      ics(vevent("UID:d", "DTSTART:20261211T090000", "SUMMARY:Daily", rrule, ...extra)),
      "2026-12-11",
      7,
    );

  it("honours COUNT, including instances before the window", () => {
    expect(times(daily("RRULE:FREQ=DAILY;COUNT=1"))).toEqual(["2026-12-11 09:00"]);
    const fromTenth = parseIcs(
      ics(vevent("UID:c", "DTSTART:20261210T090000", "SUMMARY:C", "RRULE:FREQ=DAILY;COUNT=3")),
      "2026-12-11",
      7,
    );
    expect(times(fromTenth)).toEqual(["2026-12-11 09:00", "2026-12-12 09:00"]);
  });

  it("honours UNTIL as a date and as a UTC instant", () => {
    expect(daily("RRULE:FREQ=DAILY;UNTIL=20261213").map((item) => item.date)).toEqual([
      "2026-12-11",
      "2026-12-12",
      "2026-12-13",
    ]);
    const la = parseIcs(
      ics(
        vevent(
          "UID:la",
          "DTSTART;TZID=America/Los_Angeles:20261211T090000",
          "SUMMARY:LA",
          "RRULE:FREQ=DAILY;UNTIL=20261213T170000Z",
        ),
      ),
      "2026-12-11",
      7,
    );
    expect(times(la)).toEqual(["2026-12-12 01:00", "2026-12-13 01:00", "2026-12-14 01:00"]);
  });

  it("removes EXDATE instances across lines and comma lists", () => {
    expect(
      daily(
        "RRULE:FREQ=DAILY",
        "EXDATE:20261212T090000",
        "EXDATE:20261213T090000,20261214T090000",
      ).map((item) => item.date),
    ).toEqual(["2026-12-11", "2026-12-15", "2026-12-16", "2026-12-17"]);
  });

  it("matches EXDATE by instant for TZID and UTC values", () => {
    const events = parseIcs(
      ics(
        vevent(
          "UID:la",
          "DTSTART;TZID=America/Los_Angeles:20261210T090000",
          "SUMMARY:LA",
          "RRULE:FREQ=DAILY",
          "EXDATE;TZID=America/Los_Angeles:20261211T090000",
          "EXDATE:20261213T170000Z",
        ),
      ),
      "2026-12-11",
      7,
    );
    expect(events.map((item) => item.date)).toEqual([
      "2026-12-11",
      "2026-12-13",
      "2026-12-15",
      "2026-12-16",
      "2026-12-17",
    ]);
  });

  it("counts EXDATE'd instances towards COUNT", () => {
    expect(
      daily("RRULE:FREQ=DAILY;COUNT=3", "EXDATE:20261212T090000").map((item) => item.date),
    ).toEqual(["2026-12-11", "2026-12-13"]);
  });

  it("removes all-day EXDATE values", () => {
    const events = parseIcs(
      ics(
        vevent(
          "UID:ad",
          "DTSTART;VALUE=DATE:20261211",
          "SUMMARY:Leave",
          "RRULE:FREQ=DAILY;COUNT=3",
          "EXDATE;VALUE=DATE:20261212",
        ),
      ),
      "2026-12-11",
      7,
    );
    expect(times(events)).toEqual(["2026-12-11 all-day", "2026-12-13 all-day"]);
  });

  it("replaces and cancels instances with RECURRENCE-ID overrides", () => {
    const events = parseIcs(
      ics(
        vevent(
          "UID:series",
          "RECURRENCE-ID:20261212T090000",
          "DTSTART:20261212T150000",
          "DTEND:20261212T153000",
          "SUMMARY:Moved sync",
        ),
        vevent(
          "UID:series",
          "RECURRENCE-ID:20261213T090000",
          "DTSTART:20261213T090000",
          "STATUS:CANCELLED",
          "SUMMARY:Sync",
        ),
        vevent(
          "UID:series",
          "DTSTART:20261211T090000",
          "DTEND:20261211T093000",
          "SUMMARY:Sync",
          "RRULE:FREQ=DAILY;COUNT=4",
        ),
      ),
      "2026-12-11",
      7,
    );
    expect(events.map((item) => [item.date, item.start, item.end, item.title])).toEqual([
      ["2026-12-11", "09:00", "09:30", "Sync"],
      ["2026-12-12", "15:00", "15:30", "Moved sync"],
      ["2026-12-14", "09:00", "09:30", "Sync"],
    ]);
    expect(events[1]?.id).toBe("series@2026-12-12T01:00:00.000Z");
    expect(new Set(events.map((item) => item.id)).size).toBe(3);
  });

  it("matches TZID and UTC RECURRENCE-ID values by instant", () => {
    const events = parseIcs(
      ics(
        vevent(
          "UID:la",
          "DTSTART;TZID=America/Los_Angeles:20261211T090000",
          "DTEND;TZID=America/Los_Angeles:20261211T100000",
          "SUMMARY:LA sync",
          "RRULE:FREQ=DAILY;COUNT=3",
        ),
        vevent(
          "UID:la",
          "RECURRENCE-ID;TZID=America/Los_Angeles:20261212T090000",
          "DTSTART;TZID=America/Los_Angeles:20261212T130000",
        ),
        vevent("UID:la", "RECURRENCE-ID:20261213T170000Z", "STATUS:CANCELLED"),
      ),
      "2026-12-11",
      7,
    );
    expect(events.map((item) => [item.date, item.start, item.end, item.title])).toEqual([
      ["2026-12-12", "01:00", "02:00", "LA sync"],
      ["2026-12-13", "05:00", "06:00", "LA sync"],
    ]);
  });

  it("repeats every other week on the listed days", () => {
    const events = parseIcs(
      ics(
        vevent(
          "UID:w",
          "DTSTART:20261201T100000",
          "SUMMARY:Fortnightly",
          "RRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=TU,TH",
        ),
      ),
      "2026-12-01",
      21,
    );
    expect(events.map((item) => item.date)).toEqual([
      "2026-12-01",
      "2026-12-03",
      "2026-12-15",
      "2026-12-17",
    ]);
  });

  it("counts weekly intervals from WKST (RFC 5545 examples)", () => {
    const run = (wkst: string) =>
      parseIcs(
        ics(
          vevent(
            "UID:r",
            "DTSTART:19970805T090000",
            "SUMMARY:RFC",
            `RRULE:FREQ=WEEKLY;INTERVAL=2;COUNT=4;BYDAY=TU,SU;WKST=${wkst}`,
          ),
        ),
        "1997-08-01",
        40,
      ).map((item) => item.date);
    expect(run("MO")).toEqual(["1997-08-05", "1997-08-10", "1997-08-19", "1997-08-24"]);
    expect(run("SU")).toEqual(["1997-08-05", "1997-08-17", "1997-08-19", "1997-08-31"]);
  });

  it("keeps a zoned daily event on its own wall clock across a DST change", () => {
    const events = parseIcs(
      ics(
        vevent(
          "UID:dst",
          "DTSTART;TZID=America/Los_Angeles:20261030T090000",
          "SUMMARY:LA standup",
          "RRULE:FREQ=DAILY",
        ),
      ),
      "2026-10-30",
      7,
    );
    expect(times(events)).toEqual([
      "2026-10-31 00:00",
      "2026-11-01 00:00",
      "2026-11-02 01:00",
      "2026-11-03 01:00",
      "2026-11-04 01:00",
      "2026-11-05 01:00",
    ]);
  });

  it("expands simple monthly and yearly rules", () => {
    const run = (start: string, rrule: string, fromDay: string, days: number) =>
      parseIcs(
        ics(vevent("UID:m", `DTSTART:${start}`, "SUMMARY:M", `RRULE:${rrule}`)),
        fromDay,
        days,
      ).map((item) => item.date);
    expect(run("20261013T100000", "FREQ=MONTHLY;BYDAY=2TU", "2026-11-01", 80)).toEqual([
      "2026-11-10",
      "2026-12-08",
      "2027-01-12",
    ]);
    expect(run("20261031T100000", "FREQ=MONTHLY", "2026-11-01", 70)).toEqual(["2026-12-31"]);
    expect(
      run("20261030T100000", "FREQ=MONTHLY;BYDAY=MO,TU,WE,TH,FR;BYSETPOS=-1", "2026-11-01", 61),
    ).toEqual(["2026-11-30", "2026-12-31"]);
    expect(run("20201212T100000", "FREQ=YEARLY", "2026-12-11", 7)).toEqual(["2026-12-12"]);
  });

  it("skips rules it cannot expand instead of guessing", () => {
    expect(daily("RRULE:FREQ=DAILY;BYHOUR=9,15")).toEqual([]);
    expect(daily("RRULE:FREQ=HOURLY")).toEqual([]);
  });

  it("expands long-running series without running away", () => {
    const old = parseIcs(
      ics(vevent("UID:o", "DTSTART:19500101T080000", "SUMMARY:Old", "RRULE:FREQ=DAILY")),
      "2026-12-11",
      7,
    );
    expect(old).toHaveLength(7);
    const counted = parseIcs(
      ics(
        vevent(
          "UID:c",
          "DTSTART:20000101T080000",
          "SUMMARY:Counted",
          "RRULE:FREQ=DAILY;COUNT=10000",
        ),
      ),
      "2026-12-11",
      7,
    );
    // 10,000 days from 2000-01-01 ends on 2027-05-18.
    expect(counted).toHaveLength(7);
  });
});

describe("window", () => {
  it("includes a timed event that overlaps the window start and excludes the window end", () => {
    const events = parseIcs(
      ics(
        vevent("UID:late", "DTSTART:20261210T233000", "DTEND:20261211T003000", "SUMMARY:Late"),
        vevent("UID:edge", "DTSTART:20261218T000000", "SUMMARY:Edge"),
      ),
      "2026-12-11",
      7,
    );
    expect(events.map((item) => item.title)).toEqual(["Late"]);
  });

  it("keeps all-day dates and shows a multi-day event that began earlier on the first day", () => {
    const events = parseIcs(
      ics(
        vevent("UID:a", "DTSTART;VALUE=DATE:20261212", "SUMMARY:Day off"),
        vevent("UID:b", "DTSTART;VALUE=DATE:20261209", "DTEND;VALUE=DATE:20261214", "SUMMARY:Trip"),
        vevent(
          "UID:c",
          "DTSTART;VALUE=DATE:20261209",
          "DTEND;VALUE=DATE:20261211",
          "SUMMARY:Ended",
        ),
      ),
      "2026-12-11",
      7,
    );
    expect(events.map((item) => [item.date, item.start, item.end, item.title])).toEqual([
      ["2026-12-11", undefined, undefined, "Trip"],
      ["2026-12-12", undefined, undefined, "Day off"],
    ]);
  });
});
