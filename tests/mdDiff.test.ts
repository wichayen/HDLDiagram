import { test } from "node:test";
import assert from "node:assert/strict";
import { diff, mergeMarkdown, mergeWords, pieces, sourceRows } from "../tools/SimpleMarkdownEditor/src/diff";

const apply = (ops: [number, string][], side: 1 | 2) => ops.filter(([op]) => op !== side).map(([, t]) => t);

test("diff: shortest script that rebuilds both sides", () => {
  const cases = [
    ["abcabba", "cbabac"],
    ["", "abc"],
    ["abc", ""],
    ["same", "same"],
    ["kitten", "sitting"],
  ];
  for (const [a, b] of cases) {
    const ops = diff([...a], [...b]);
    assert.equal(apply(ops, 2).join(""), a);
    assert.equal(apply(ops, 1).join(""), b);
  }
  assert.equal(diff([..."abcabba"], [..."cbabac"]).filter(([op]) => op).length, 5);
});

test("pieces: code blocks, math and front matter are whole", () => {
  assert.deepEqual(pieces("---\na: 1\n---\ntext\n```js\nx\n```\n$$\ny\n$$\n"), ["---\na: 1\n---\n", "text\n", "```js\nx\n```\n", "$$\ny\n$$\n"]);
});

test("words: changed words marked, line marks kept", () => {
  assert.equal(mergeWords("The counter stops.\n", "The counter halts.\n"), "The counter <del>stops</del><ins>halts</ins>.\n");
  assert.equal(mergeWords("- a\n- b\n", "- a\n"), "- a\n- <del>b</del>\n");
  assert.equal(mergeWords("## Old title\n", "### Old title\n"), "### Old title\n");
  assert.equal(mergeWords("| STATUS | 8 |\n", "| STATUS | 16 |\n"), "| STATUS | <del>8</del><ins>16</ins> |\n");
  assert.equal(mergeWords("see [a](x) now\n", "see [b](y) now\n"), "see <del>[a](x)</del><ins>[b](y)</ins> now\n");
});

test("words: Thai text is split into words", () => {
  const out = mergeWords("ตั้งค่าเวลาสูงสุด\n", "ตั้งค่าเวลาต่ำสุด\n");
  assert.match(out, /^ตั้งค่าเวลา<del>สูง<\/del><ins>ต่ำ<\/ins>สุด\n$|^ตั้งค่าเวลา<del>สูงสุด<\/del><ins>ต่ำสุด<\/ins>\n$/);
});

test("merge: a changed code block shows old and new side by side", () => {
  const out = mergeMarkdown("a\n```\nx\n```\nb\n", "a\n```\ny\n```\nb\n");
  assert.match(out, /<div class="diff-pair">[\s\S]*<div class="diff-old">\n\n```\nx\n```\n[\s\S]*<div class="diff-new">\n\n```\ny\n```\n/);
  assert.ok(out.startsWith("a\n") && out.endsWith("b\n"));
});

test("source rows: numbers and word parts", () => {
  const rows = sourceRows("a\nb c\nd\n", "a\nb x\nd\ne\n");
  assert.deepEqual(
    rows.map((r) => [r.op, r.oldNo ?? null, r.newNo ?? null, r.text]),
    [
      [0, 1, 1, "a"],
      [1, 2, null, "b c"],
      [2, null, 2, "b x"],
      [0, 3, 3, "d"],
      [2, null, 4, "e"],
    ],
  );
  assert.deepEqual(rows[2].parts, [
    [0, "b"],
    [0, " "],
    [2, "x"],
  ]);
});

test("words: a rewritten line shows whole, old then new", () => {
  assert.equal(mergeWords("Old note about the reset value.\n", "The reset value is 0x0000 after power-up.\n"), "<del>Old note about the reset value.</del>\n<ins>The reset value is 0x0000 after power-up.</ins>\n");
  assert.equal(mergeWords("a b\nc d\n", "a x\nc d e\n"), "a <del>b</del><ins>x</ins>\nc d <ins>e</ins>\n");
});

test("side by side: blocks paired, changed words on each side", async () => {
  const { splitRows, mdBlocks, splitSourceRows } = await import("../tools/SimpleMarkdownEditor/src/diff");
  assert.deepEqual(mdBlocks("# T\n\npara\nline\n\n| a |\n|---|\n| 1 |\n```\nx\n```\n"), ["# T\n", "para\nline\n", "| a |\n|---|\n| 1 |\n", "```\nx\n```\n"]);
  const multi = splitRows("- a one\n- the bit width is two\n- gone\n", "- a one\n- the bit width is three\n");
  assert.deepEqual([multi[0].left, multi[0].right], ["- a one\n- the bit width is <del>two</del>\n- <del>gone</del>\n", "- a one\n- the bit width is <ins>three</ins>\n"]);
  const list = splitRows("- Enable bit\n- Old mode bit\n- Interrupt bit\n", "- Enable bit\n- Interrupt bit\n- New trigger bit\n")[0];
  assert.deepEqual([list.left, list.right], ["- Enable bit\n- <del>Old mode bit</del>\n- Interrupt bit\n", "- Enable bit\n- Interrupt bit\n- <ins>New trigger bit</ins>\n"]);
  const table = splitRows("| a | b |\n|---|---|\n| 1 | 2 |\n", "| a | b |\n|---|---|\n| 1 | 3 |\n| 4 | 5 |\n")[0];
  assert.equal(table.left, "| a | b |\n|---|---|\n| 1 | <del>2</del> |\n");
  assert.equal(table.right, "| a | b |\n|---|---|\n| 1 | <ins>3</ins> |\n| <ins>4</ins> | <ins>5</ins> |\n");
  const rows = splitRows("# T\n\nThe value is 8.\n\nGone.\n", "# T\n\nThe value is 16.\n\nNew one.\n\nMore.\n");
  assert.deepEqual(
    rows.map((r) => [r.op, r.left ?? null, r.right ?? null]),
    [
      [0, "# T\n", "# T\n"],
      [3, "The value is <del>8</del>.\n", "The value is <ins>16</ins>.\n"],
      [3, "<del>Gone.</del>\n", "<ins>New one.</ins>\n"],
      [2, null, "More.\n"],
    ],
  );
  assert.deepEqual(
    splitSourceRows("a\nb\n", "a\nc\nd\n").map(([l, r]) => [l?.text ?? null, r?.text ?? null]),
    [
      ["a", "a"],
      ["b", "c"],
      [null, "d"],
    ],
  );
});
