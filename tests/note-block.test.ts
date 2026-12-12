// Edit button: finding the block in the note and writing the editor's code back.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { findBlock, replaceBlock } from "../src/noteBlock";

const note = ["# Note", "", "```hdldiagram", "diagram \"A\" is", "end diagram;", "```", "", "text"].join("\n");

describe("note block", () => {
  it("finds the block and replaces only its code", () => {
    const b = findBlock(note, 2, 5, 'diagram "A" is\nend diagram;\n')!;
    assert.deepEqual(b, { start: 2, source: 'diagram "A" is\nend diagram;' });
    const out = replaceBlock(note, b, 'diagram "B" is\n\nend diagram;');
    assert.equal(out, ["# Note", "", "```hdldiagram", 'diagram "B" is', "", "end diagram;", "```", "", "text"].join("\n"));
  });

  it("keeps CRLF line ends", () => {
    const crlf = note.replace(/\n/g, "\r\n");
    const b = findBlock(crlf, 2, 5, "")!;
    assert.equal(replaceBlock(crlf, b, "x"), ["# Note", "", "```hdldiagram", "x", "```", "", "text"].join("\r\n"));
  });

  it("picks the matching block in a callout and keeps the quote prefix", () => {
    const callout = ["> [!note]", "> ```hdldiagram", "> one", "> ```", ">", "> ```hdldiagram", "> two", ">", "> ```"].join("\n");
    const b = findBlock(callout, 0, 8, "two\n")!;
    assert.deepEqual(b, { start: 5, source: "two\n" });
    assert.equal(replaceBlock(callout, b, "2\n\nB"), ["> [!note]", "> ```hdldiagram", "> one", "> ```", ">", "> ```hdldiagram", "> 2", ">", "> B", "> ```"].join("\n"));
  });

  it("refuses to write when the block changed in the note", () => {
    const b = findBlock(note, 2, 5, "")!;
    assert.throws(() => replaceBlock(note.replace("end diagram;", "end  diagram;"), b, "x"), /changed in the note/);
    assert.throws(() => replaceBlock("# moved\n" + note, b, "x"), /changed in the note/);
  });
});
