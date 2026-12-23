import { test } from "node:test";
import assert from "node:assert/strict";
import { autoScale, csvCells, ganttSvg, parseDate, parseGantt } from "../tools/SimpleMarkdownEditor/src/tinygantt/gantt";

test("tinygantt: dates", () => {
  assert.equal(parseDate("1970-01-02"), 1);
  assert.equal(parseDate("2027/1/5"), parseDate("2027-01-05"));
  assert.equal(parseDate("2027-02-30"), null);
  assert.equal(parseDate("2027-13-01"), null);
});

test("tinygantt: CSV cells, quoted", () => {
  assert.deepEqual(csvCells('"Survey, part 1",2027-01-01, 2027-01-02 ,A'), ["Survey, part 1", "2027-01-01", "2027-01-02", "A"]);
  assert.deepEqual(csvCells('"say ""hi""",x'), ['say "hi"', "x"]);
});

test("tinygantt: block with keys, header, lengths, milestones, errors", () => {
  const g = parseGantt(
    [
      "type: gantt",
      "title: Plan",
      "scale: weeks",
      "today: 2027-01-03",
      "task,start,end,group",
      "# a comment",
      "A,2027-01-01,2027-01-10,One",
      "B,2027-01-05,2w,Two",
      "C,2027-01-20,,One",
      "D,2027-01-09,2027-01-01,Two",
      "E,soon,2027-01-01,Two",
    ].join("\n"),
  );
  assert.equal(g.title, "Plan");
  assert.equal(g.scale, "week");
  assert.equal(g.today, parseDate("2027-01-03"));
  assert.deepEqual(g.rows.map((r) => [r.task, r.end - r.start + 1, r.milestone, r.group]), [
    ["A", 10, false, "One"],
    ["B", 14, false, "Two"],
    ["C", 1, true, "One"],
  ]);
  assert.equal(g.errors.length, 2);
  assert.match(g.errors[0], /^Line 10: it ends before it starts/);
});

test("tinygantt: columns in another order, no header", () => {
  const g = parseGantt("group,task,end,start\nX,Job,2027-01-02,2027-01-01");
  assert.deepEqual([g.rows[0].task, g.rows[0].group], ["Job", "X"]);
  assert.equal(parseGantt("Job,2027-01-01,2027-01-02").rows[0].task, "Job");
});

test("tinygantt: scale and SVG", () => {
  assert.equal(autoScale(30), "day");
  assert.equal(autoScale(100), "week");
  assert.equal(autoScale(365), "month");
  assert.equal(autoScale(1500), "year");
  const g = parseGantt("A,2027-01-01,2027-01-10,One\nB <x>,2027-01-05,,Two");
  const { svg, scale } = ganttSvg(g, null, parseDate("2027-01-03")!);
  assert.equal(scale, "day");
  assert.match(svg, /^<svg /);
  assert.match(svg, /B &lt;x&gt;/);
  assert.match(svg, />Today</);
  assert.equal((svg.match(/class="tg-bar"/g) ?? []).length, 2);
  assert.doesNotMatch(ganttSvg(g, "month", parseDate("2030-01-01")!).svg, />Today</);
  const year = ganttSvg(g, "year", parseDate("2027-01-03")!).svg;
  assert.match(year, />2027</);
  assert.match(year, />Q4</);
});

test("tinygantt: a month's name is left out where it would run into the next one", () => {
  const months = (source: string) => [...ganttSvg(parseGantt(source), "week", 0).svg.matchAll(/class="tg-upper"[^>]*>([^<]*)</g)].map((m) => m[1]);
  assert.deepEqual(months("A,2027-01-04,8w"), ["Jan 2027", "Feb 2027", "Mar 2027"]); // from Dec 28: no room for Dec
  assert.deepEqual(months("A,2026-12-28,5w"), ["Dec 2026", "Jan 2027", "Feb 2027"]); // from Dec 21: room
});
