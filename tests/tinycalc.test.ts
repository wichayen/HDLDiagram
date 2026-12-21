import { test } from "node:test";
import assert from "node:assert/strict";
import { calcBlock, runBlock } from "../tools/SimpleMarkdownEditor/src/tinycalc/block";

/** The result (or error) of a one-line block. */
const calc = (line: string) => {
  const [row] = runBlock(line);
  return row.error ?? row.value;
};

const check = (cases: [string, string][]) => {
  for (const [line, want] of cases) assert.equal(calc(line), want, line);
};

test("tinycalc: arithmetic and precedence", () => {
  check([
    ["10 + 20", "30"],
    ["50 - 10", "40"],
    ["100 / 4", "25"],
    ["10 / 4", "2.5"],
    ["10 % 3", "1"],
    ["2 + 3 * 4", "14"],
    ["(10 + 20) * 2", "60"],
    ["2 ^ 8", "256"],
    ["2 ^ 3 ^ 2", "512"],
    ["-2 ^ 2", "-4"],
    ["2 ^ -1", "0.5"],
    ["--3", "3"],
    ["0.1 + 0.2", "0.3"],
    ["1.5e3 + 1", "1501"],
    [".5 * 4", "2"],
  ]);
});

test("tinycalc: number formats; hex in, hex out", () => {
  check([
    ["0xFF", "0xFF"],
    ["0x10 + 1", "0x11"],
    ["0x1000 + 4 * 0x10", "0x1040"],
    ["0b1111_0000", "240"],
    ["0o377", "255"],
    ["0x0000_00ff", "0xFF"],
    ["1_000_000", "1000000"],
    ["16 - 0x20", "-0x10"],
  ]);
});

test("tinycalc: 64-bit integers stay exact", () => {
  check([
    ["2 ^ 64 - 1", "18446744073709551615"],
    ["0xFFFF_FFFF_FFFF_FFFF + 1", "0x10000000000000000"],
    ["9007199254740993 * 3", "27021597764222979"],
    ["0xFFFFFFFFFFFFFFFF / 0xFFFFFFFF", "0x100000001"],
  ]);
});

test("tinycalc: text and &", () => {
  check([
    ['"CTRL" & "-" & "REG"', "CTRL-REG"],
    ['"REG_" & 0x10', "REG_0x10"],
    ['"A" & 1 + 2', "A3"],
    ['"10" + 5', "15"],
    ['"say \\"hi\\""', 'say "hi"'],
    ['"a # b" # a comment', "a # b"],
  ]);
});

test("tinycalc: errors", () => {
  check([
    ["10 / 0", "Arithmetic error: division by zero"],
    ["10 % 0", "Arithmetic error: modulo by zero"],
    ["1.5 / 0", "Arithmetic error: division by zero"],
    ["2 ^ 100000", "Arithmetic error: the result is larger than 4096 bits"],
    ["(-8) ^ 0.5", "Arithmetic error: the result is not a real number"],
    ["1 +", "Syntax error: the expression is incomplete"],
    ["(1 + 2", 'Syntax error: missing ")"'],
    ["1 2", "Syntax error: unexpected number"],
    ["1 = 2", 'Syntax error: unexpected "="'],
    ["1 $ 2", 'Syntax error: unexpected character "$"'],
    ['"open', "Syntax error: text is missing its closing quote"],
    ["0xFG", "Conversion error: 0xFG is not a valid number"],
    ["0b102", "Conversion error: 0b102 is not a valid number"],
    ['"abc" * 2', 'Conversion error: "abc" is not a number'],
    ["FOO(1, 2)", "Unsupported function: FOO() is not a TinyCalc function"],
    ["X + 1", "Undefined variable: X is not defined"],
    ["A1", "Reference error: A1 needs a table above it in the block"],
    ["SUM(A1:A3)", "Reference error: A1 needs a table above it in the block"],
    ["A1:A3", "Reference error: a range (A1:A3) can only be given to a function such as SUM() or CONCAT()"],
    ["A1:", "Syntax error: A1: must be followed by a cell, as in A1:B10"],
    ["A1 = 3", "Reference error: A1 is a table cell, so it cannot be a variable name"],
  ]);
});

test("tinycalc: a block - variables, comments, blank lines, one row per expression", () => {
  const rows = runBlock(["# Calculate total address space", "WIDTH = 16", "", "SIZE = 2 ^ WIDTH", "SIZE / 1024 # in KiB"].join("\n"));
  assert.deepEqual(rows, [
    { line: 2, name: "WIDTH", value: "16", numeric: true },
    { line: 4, name: "SIZE", value: "65536", numeric: true },
    { line: 5, name: undefined, value: "64", numeric: true },
  ]);
});

test("tinycalc: a failing line does not stop the rest; using its variable names the cause", () => {
  const rows = runBlock("A = 10\nB = A / 0\nC = B + 1\nD = A * 2\nA = 1 +\nA");
  assert.deepEqual(
    rows.map((r) => [r.name, r.error ?? r.value]),
    [
      ["A", "10"],
      ["B", "Arithmetic error: division by zero"],
      ["C", "Undefined variable: B has an error"],
      ["D", "20"],
      ["A", "Syntax error: the expression is incomplete"],
      [undefined, "Undefined variable: A has an error"],
    ],
  );
});

test("tinycalc: names that are not cells, reassignment, CRLF", () => {
  const rows = runBlock('ADDR0 = 0x100\r\nADDR0 = ADDR0 + 4\r\nA0 = "x"\r\nA0 & ADDR0');
  assert.deepEqual(
    rows.map((r) => r.value),
    ["0x100", "0x104", "x", "x0x104"],
  );
});

// The register table from the user's own documents: a 32-bit register in two bit rows.
const REGISTER = `| **bit** | **31** | **30** | **29** | **28** | **27** | **26** | **25** | **24** | **23** | **22** | **21** | **20** | **19** | **18** | **17** | **16** |
| :-----: | :----: | :----: | :----: | :----: | :----: | :----: | :----: | :----: | :----: | :----: | :----: | :----: | :----: | :----: | :----: | :----: |
|   RST   |  (0)   |  (0)   |  (0)   |  (0)   |  (0)   |  (0)   |  (0)   |  (0)   |  (0)   |  (0)   |  (0)   |  (0)   |  (0)   |  (0)   |  (0)   |  (0)   |
| **bit** | **15** | **14** | **13** | **12** | **11** | **10** | **9**  | **8**  | **7**  | **6**  | **5**  | **4**  | **3**  | **2**  | **1**  | **0**  |
|   RST   |  (0)   |  (0)   |  (0)   |  (0)   |  (0)   |  (0)   |  (0)   |  (0)   |   1    |   1    |   1    |   1    |   1    |   1    |   1    |   1    |`;

/** The results of the formula lines under a table. */
const under = (table: string, ...lines: string[]) => runBlock([table, "", ...lines].join("\n")).map((r) => r.error ?? r.value);

test("tinycalc: a register's reset value, Excel style: CONCAT a range, then BIN2HEX", () => {
  assert.deepEqual(
    under(
      REGISTER,
      "temp = CONCAT(B1:Q1, B3:Q3)",
      'temp = SUBSTITUTE(SUBSTITUTE(temp, "(", ""), ")", "")',
      "hex = bin2hex(temp, 32)",
      '初期値 = "0x" & LEFT(hex, 4) & "_" & RIGHT(hex, 4)',
      "HEX2DEC(hex)",
    ),
    ["(0)(0)(0)(0)(0)(0)(0)(0)(0)(0)(0)(0)(0)(0)(0)(0)(0)(0)(0)(0)(0)(0)(0)(0)11111111", "00000000000000000000000011111111", "000000FF", "0x0000_00FF", "255"],
  );
});

const REGS = "| Register | Address | Description |\n|---|---|---|\n| CTRL | 0x00 | Control Register |\n| **STATUS** | 0x04 | Status Register |";

test("tinycalc: cell references read the nearest table above", () => {
  assert.deepEqual(under(REGS, 'A1 & "-" & B1', "B2 + 4", "A2", "D1", "A3", "B2 * C1"), [
    "CTRL-0x00",
    "0x8",
    "STATUS",
    "Reference error: D1 is outside the table (3 columns, 2 rows)",
    "Reference error: A3 is outside the table (3 columns, 2 rows)",
    'Conversion error: "Control Register" is not a number',
  ]);
  // A later table takes over; lines between see the first one.
  assert.deepEqual(runBlock(`${REGS}\nA1\n| x |\n|---|\n| 42 |\nA1`).map((r) => r.value), ["CTRL", "42"]);
});

test("tinycalc: = cells are formulas, shown as their results", () => {
  const block = ["BASE = 0x4000_0000", "| Register | Offset | Address |", "|:--|--:|--:|", "| CTRL | 0x00 | =BASE + B1 |", '| STATUS | 0x04 | =BASE + B2 |', "| LAST | =B2 + 4 | =BASE + B3 |", "C3 - C1"].join("\n");
  const [vars, table, rows] = calcBlock(block);
  assert.equal(vars.kind, "rows");
  assert.equal(
    table.kind === "table" && table.markdown,
    ["| Register | Offset | Address |", "|:--|--:|--:|", "| CTRL | 0x00 | 0x40000000 |", "| STATUS | 0x04 | 0x40000004 |", "| LAST | 0x8 | 0x40000008 |"].join("\n"),
  );
  assert.deepEqual(rows.kind === "rows" && rows.rows.map((r) => r.value), ["0x8"]);
});

test("tinycalc: formula cell errors - shown in the cell, named by cells that use them", () => {
  const [table] = calcBlock("| a | b | c |\n|---|---|---|\n| =B1 | =A1 | =1/0 |\n| =C1 + 1 | =a b | =x = 1 |");
  assert.ok(table.kind === "table");
  assert.deepEqual(Object.fromEntries(table.errors), {
    A1: "Reference error: B1 has an error",
    B1: "Reference error: circular reference through A1",
    C1: "Arithmetic error: division by zero",
    A2: "Reference error: C1 has an error",
    B2: 'Syntax error: unexpected "b"',
    C2: "Syntax error: a cell formula cannot set a variable",
  });
  assert.match(table.markdown, /\| <span class="tinycalc-cell-error" aria-label="Reference error: B1 has an error">#ERROR<\/span> \|/);
});

test("tinycalc: a table without a separator row, short rows, pipes and Markdown in results", () => {
  const [table] = calcBlock('| a | b |\n| 1 |\n| ="x\\|*y*" | 2 |');
  assert.equal(table.kind === "table" && table.markdown, '| a | b |\n| --- | --- |\n| 1 |  |\n| x\\|\\*y\\* | 2 |');
});

test("tinycalc: basic math functions", () => {
  check([
    ["SUM(10,20,30)", "60"],
    ["SUM()", "0"],
    ["SUM(0x10, 1)", "0x11"],
    ["ABS(-10)", "10"],
    ["ABS(-1.5)", "1.5"],
    ["MIN(10,20,5)", "5"],
    ["MAX(10,20,5)", "20"],
    ["MAX(1, 2.5)", "2.5"],
    ["ROUND(3.14159,2)", "3.14"],
    ["ROUND(2.5)", "3"],
    ["ROUND(-2.5)", "-3"],
    ["ROUND(1234, -2)", "1200"],
    ["CEIL(10.2)", "11"],
    ["FLOOR(10.8)", "10"],
    ["FLOOR(-10.2)", "-11"],
    ["POW(2,8)", "256"],
    ["SQRT(256)", "16"],
    ["SQRT(2)", "1.4142135623731"],
    ["LOG2(1024)", "10"],
    ["LOG2(2 ^ 100)", "100"],
    ["LOG2(10)", "3.32192809488736"],
    ["BIT(ROUND(7.2))", "0x80"],
    ["sqrt(-1)", "Arithmetic error: the square root of -1 is not a real number"],
    ["LOG2(0)", "Arithmetic error: LOG2() needs a number above 0, not 0"],
    ["MIN()", "Unsupported function: MIN() takes at least 1 value, not 0 (empty cells are left out)"],
    ["ABS(1, 2)", "Unsupported function: ABS() takes 1 argument, not 2"],
    ["ROUND(1, 2, 3)", "Unsupported function: ROUND() takes 1 to 2 arguments, not 3"],
  ]);
});

test("tinycalc: number conversion", () => {
  check([
    ['HEX2DEC("FF")', "255"],
    ['HEX2DEC("0xFF")', "255"],
    ["HEX2DEC(0xFF)", "255"],
    ["HEX2DEC(10)", "16"],
    ["DEC2HEX(255)", "FF"],
    ["DEC2HEX(255, 8)", "FF"],
    ["DEC2HEX(255, 16)", "00FF"],
    ["DEC2HEX(255, 32)", "000000FF"],
    ['BIN2DEC("11111111")', "255"],
    ["DEC2BIN(255)", "11111111"],
    ["DEC2BIN(15, 8)", "00001111"],
    ['HEX2BIN("FF")', "11111111"],
    ['BIN2HEX("11111111")', "FF"],
    ['BIN2HEX("1111_0000")', "F0"],
    ["DEC2HEX(2 ^ 64 - 1)", "FFFFFFFFFFFFFFFF"],
    ['"0x" & DEC2HEX(0x1234, 32)', "0x00001234"],
    ["DEC2HEX(256, 8)", "Conversion error: 0x100 does not fit in 8 bits"],
    ["DEC2HEX(-1)", "Conversion error: DEC2HEX() needs a number of 0 or more, not -1"],
    ["DEC2HEX(1.5)", "Conversion error: the value must be a whole number, not 1.5"],
    ['HEX2DEC("FG")', 'Conversion error: "FG" is not a hex number'],
    ['BIN2HEX("(0)1")', 'Conversion error: "(0)1" is not a binary number'],
    ['BIN2HEX("")', 'Conversion error: "" is not a binary number'],
  ]);
});

test("tinycalc: bitwise and register bit functions", () => {
  check([
    ["AND(0xFF,0x0F)", "0xF"],
    ["OR(0xF0,0x0F)", "0xFF"],
    ["XOR(0xFF,0x0F)", "0xF0"],
    ["OR(1, 2, 4)", "0x7"],
    ["NOT(0x00, 8)", "0xFF"],
    ["NOT(0x00, 16)", "0xFFFF"],
    ["NOT(0x0F, 8)", "0xF0"],
    ["LSHIFT(1,4)", "0x10"],
    ["RSHIFT(16,2)", "0x4"],
    ["LSHIFT(1, 63) + 0", "0x8000000000000000"],
    ["NOT(0, 64)", "0xFFFFFFFFFFFFFFFF"],
    ["BIT(7)", "0x80"],
    ["MASK(7,0)", "0xFF"],
    ["MASK(15,8)", "0xFF00"],
    ["MASK(63,0)", "0xFFFFFFFFFFFFFFFF"],
    ["GETBIT(0xFF,3)", "1"],
    ["GETBIT(0xF7,3)", "0"],
    ["GETBITS(0xABCD,7,4)", "0xC"],
    ["SETBIT(0x00,7)", "0x80"],
    ["CLEARBIT(0xFF,7)", "0x7F"],
    ["NOT(0x100, 8)", "Conversion error: 0x100 does not fit in 8 bits"],
    ["AND(-1, 1)", "Conversion error: AND() needs values of 0 or more, not -1"],
    ["BIT(-1)", "Bit range error: BIT(): bit -1 is not from 0 to 4095"],
    ["MASK(0, 7)", "Bit range error: MASK(): msb 0 is below lsb 7"],
    ["AND(1)", "Unsupported function: AND() takes at least 2 values, not 1 (empty cells are left out)"],
  ]);
});

test("tinycalc: text functions", () => {
  check([
    ['CONCAT("A","B","C")', "ABC"],
    ['LEFT("REGISTER",3)', "REG"],
    ['RIGHT("REGISTER",3)', "TER"],
    ['MID("REGISTER",2,3)', "EGI"],
    ['LEN("REGISTER")', "8"],
    ["LEN(255)", "3"],
    ['UPPER("control")', "CONTROL"],
    ['LOWER("CONTROL")', "control"],
    ['TRIM(" CTRL ")', "CTRL"],
    ['REPLACE("REG_A",5,1,"B")', "REG_B"],
    ['SUBSTITUTE("REG_A","A","B")', "REG_B"],
    ['SUBSTITUTE("(0)(1)", "(", "")', "0)1)"],
    ['REPEAT("0",4)', "0000"],
    ['FIND("B","ABC")', "2"],
    ['FIND("B","ABCB", 3)', "4"],
    ['PADLEFT("FF",8,"0")', "000000FF"],
    ['PADRIGHT("REG",6,"_")', "REG___"],
    ['FIND("Z","ABC")', 'Unsupported function: FIND(): "Z" is not in "ABC"'],
    ['MID("ABC", 0, 1)', "Conversion error: MID() start must be from 1 to 65536, not 0"],
    ['LEFT("ABC", -1)', "Conversion error: LEFT() length must be from 0 to 65536, not -1"],
  ]);
});

test("tinycalc: ranges - row by row, blanks left out, only for list functions", () => {
  const t = "| a | b | c |\n|---|---|---|\n| 1 | 2 | 3 |\n| 4 |  | 6 |";
  assert.deepEqual(under(t, "SUM(A1:C2)", "CONCAT(A1:C2)", "SUM(C2:A1)", "MAX(A1:A2, 10)", "CONCAT(B2:B2)", "MAX(B2:B2)", "ABS(A1:A2)", "SUM(A1:D1)", "OR(A1:C1)"), [
    "16",
    "12346",
    "16",
    "10",
    "",
    "Unsupported function: MAX() takes at least 1 value, not 0 (empty cells are left out)",
    "Unsupported function: ABS() does not take a range",
    "Reference error: D1 is outside the table (3 columns, 2 rows)",
    "0x3",
  ]);
  // A formula cell can use a range of its own table.
  const [table] = calcBlock("| x | total |\n|---|---|\n| 1 | =SUM(A1:A3) |\n| 2 |  |\n| 3 |  |");
  assert.match(table.kind === "table" ? table.markdown : "", /\| 1 \| 6 \|/);
  const [cycle] = calcBlock("| x |\n|---|\n| =SUM(A1:A2) |\n| 1 |");
  assert.deepEqual(cycle.kind === "table" && Object.fromEntries(cycle.errors), { A1: "Reference error: circular reference through A1" });
});

test("tinycalc: a line ending with ; runs but is not shown; its errors still are", () => {
  assert.deepEqual(
    under(
      REGISTER,
      "temp = CONCAT(B1:Q1, B3:Q3);",
      'temp = SUBSTITUTE(SUBSTITUTE(temp, "(", ""), ")", "") ;  # strip the brackets',
      "hex = BIN2HEX(temp, 32);",
      '初期値 = "0x" & LEFT(hex, 4) & "_" & RIGHT(hex, 4)',
    ),
    ["0x0000_00FF"],
  );
  const rows = runBlock("A = 1;\nB = A / 0;\nC = B;\n;\nA");
  assert.deepEqual(
    rows.map((r) => [r.line, r.error ?? r.value]),
    [
      [2, "Arithmetic error: division by zero"],
      [3, "Undefined variable: B has an error"],
      [5, "1"],
    ],
  );
  assert.equal(calc("1; 2"), 'Syntax error: unexpected ";"');
});
