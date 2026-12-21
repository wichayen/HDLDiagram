import { test } from "node:test";
import assert from "node:assert/strict";
import { EditorState } from "@codemirror/state";
import { scan } from "../tools/SimpleMarkdownEditor/src/hongdian/headings";
import { applyEdits, headingLinks, linkKey, renameLinks, safeRenames } from "../tools/SimpleMarkdownEditor/src/hongdian/links";
import { numberEdits } from "../tools/SimpleMarkdownEditor/src/hongdian/numbering";
import { headingRenameFilter, headingsRenamed } from "../tools/SimpleMarkdownEditor/src/hongdian/renameFilter";
import { OtherNoteLinks } from "../tools/SimpleMarkdownEditor/src/hongdian/otherNotes";

const number = (text: string, remove = false) => applyEdits(text, numberEdits(scan(text).headings, remove).edits);

test("scan: ATX headings outside front matter, code, math and comments", () => {
  const text = ["---", "# not: front matter", "---", "# Title ##", "```", "# code", "```", "$$", "# math", "$$", "%%", "# comment", "%%", "#tag", "##  Two  ", "#", "    # indented code"].join("\n");
  const s = scan(text);
  assert.deepEqual(
    s.headings.map((h) => [h.level, h.text, text.slice(h.from, h.to)]),
    [
      [1, "Title", "Title"],
      [2, "Two", "Two"],
    ],
  );
  assert.equal(s.skip.length, 4);
});

test("scan: CRLF line ends", () => {
  const text = "# A\r\n\r\n## B\r\n";
  const s = scan(text);
  assert.deepEqual(
    s.headings.map((h) => text.slice(h.from, h.to)),
    ["A", "B"],
  );
});

test("numbering: starts at the top heading, even a single one; levels nest; skipped levels count 0", () => {
  const text = "# Note\n## Intro\n### Part\n## Body\n#### Deep\n## End";
  assert.equal(number(text), "# 1 Note\n## 1.1 Intro\n### 1.1.1 Part\n## 1.2 Body\n#### 1.2.0.1 Deep\n## 1.3 End");
  assert.equal(number("# A\n## B\n# C\n## D"), "# 1 A\n## 1.1 B\n# 2 C\n## 2.1 D");
});

test("numbering: renumbers old numbers, removes them", () => {
  const text = "## 3 A\n## 1.2. B\n### 9 C";
  assert.equal(number(text), "## 1 A\n## 2 B\n### 2.1 C");
  assert.equal(number(number(text), true), "## A\n## B\n### C");
});

test("links: wiki, alias, embed, nested, markdown, block links", () => {
  const text = "[[#Intro]] [[Note#Intro|see]] ![[Note#Top#Intro]] [x](Other%20note.md#Intro%20text) [[#^block]]";
  const links = headingLinks(text);
  assert.deepEqual(
    links.map((l) => [l.path, text.slice(l.from, l.to), l.md]),
    [
      ["", "Intro", false],
      ["Note", "Intro", false],
      ["Note", "Top", false],
      ["Note", "Intro", false],
      ["Other note.md", "Intro%20text", true],
    ],
  );
  assert.equal(linkKey("Intro%20Text"), "intro text");
});

test("links: rename only the links that point at the note", () => {
  const text = "[[#Intro]] [[Other#Intro]] [a](#Intro) `x` \n```\n[[#Intro]]\n```\n";
  const out = applyEdits(text, renameLinks(text, new Map([["intro", "1 Intro: start"]]), (p) => p === "", scan(text).skip));
  assert.equal(out, "[[#1 Intro start]] [[Other#Intro]] [a](#1%20Intro%20start) `x` \n```\n[[#Intro]]\n```\n");
});

test("safeRenames: leaves out ambiguous renames", () => {
  assert.deepEqual([...safeRenames(["A", "B"], ["A2", "B"])], [["a", "A2"]]);
  assert.equal(safeRenames(["A", "A"], ["A2", "A"]).size, 0); // old text shared
  assert.equal(safeRenames(["A", "B"], ["B", "B"]).size, 0); // new text shared
  assert.equal(safeRenames(["A"], [null]).size, 0); // heading gone
});

test("typing in a heading updates the links in the note, in the same transaction", () => {
  const filter = headingRenameFilter({ enabled: () => true, pointsHere: () => (p) => p === "" || p === "Me" });
  let state = EditorState.create({ doc: "## Intro\n\nSee [[#Intro]] and [[Me#Intro|here]], not [[Other#Intro]].", extensions: [filter] });
  const tr = state.update({ changes: { from: 8, insert: "duction" }, userEvent: "input.type" });
  state = tr.state;
  assert.equal(state.doc.toString(), "## Introduction\n\nSee [[#Introduction]] and [[Me#Introduction|here]], not [[Other#Intro]].");
  assert.deepEqual([...tr.effects.filter((e) => e.is(headingsRenamed)).map((e) => [...e.value])[0]], [["intro", "Introduction"]]);
  // Typing elsewhere, and undo/redo, change nothing else.
  const plain = state.update({ changes: { from: state.doc.length, insert: "!" }, userEvent: "input.type" });
  assert.equal(plain.effects.length, 0);
});

test("other notes: renames are chained and written once", async () => {
  const files = new Map([
    ["A.md", "## Intro"],
    ["B.md", "[[A#Intro]] [[C#Intro]] [x](A.md#Intro)"],
    ["C.md", "## Intro"],
  ]);
  const others = new OtherNoteLinks({
    linkingNotes: (p) => (p === "A.md" ? ["A.md", "B.md"] : []),
    resolve: (lp) => (lp.replace(/\.md$/, "") === "A" ? "A.md" : lp.replace(/\.md$/, "") === "C" ? "C.md" : null),
    process: async (p, fn) => void files.set(p, fn(files.get(p)!)),
  });
  others.add("A.md", new Map([["intro", "Intro2"]]));
  others.add("A.md", new Map([["intro2", "Introduction"]]));
  assert.equal(await others.flush(), 1);
  assert.equal(files.get("B.md"), "[[A#Introduction]] [[C#Intro]] [x](A.md#Introduction)");
  // Renamed back to where it started: nothing to do.
  others.add("A.md", new Map([["introduction", "X"]]));
  others.add("A.md", new Map([["x", "Introduction"]]));
  assert.equal(others.waiting, false);
});
