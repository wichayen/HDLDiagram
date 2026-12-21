// Tokenizer for HDLDiagram source.
import { Diagnostic, SourceLoc } from "./model";

export type TokenKind = "ident" | "string" | "number" | "punct" | "eof";

export interface Token {
  kind: TokenKind;
  value: string;
  loc: SourceLoc;
}

const PUNCT = ["=>", "{", "}", "(", ")", ";", ":", ",", "."];

// Names may use Thai and Japanese (kana, kanji, 々, half-width katakana) besides ASCII.
// Keep in step with LETTERS in the editor scripts (tools/HDLDiagram_editor/static).
const LETTER = /[A-Za-z_\u0E00-\u0E7F\u3005\u3040-\u30FF\u3400-\u4DBF\u4E00-\u9FFF\uFF66-\uFF9F]/;
const isIdentStart = (c: string) => LETTER.test(c);
const isIdentChar = (c: string) => LETTER.test(c) || (c >= "0" && c <= "9");
const isDigit = (c: string) => /[0-9]/.test(c);

export function tokenize(src: string): { tokens: Token[]; diagnostics: Diagnostic[] } {
  const tokens: Token[] = [];
  const diagnostics: Diagnostic[] = [];
  let i = 0;
  let line = 1;
  let col = 1;

  const advance = (n = 1) => {
    for (let k = 0; k < n; k++) {
      if (src[i] === "\n") {
        line++;
        col = 1;
      } else {
        col++;
      }
      i++;
    }
  };

  while (i < src.length) {
    const c = src[i];
    const loc = { line, col };

    // Whitespace
    if (/\s/.test(c)) {
      advance();
      continue;
    }
    // Comments: `//` (spec) and `--` (VHDL habit), both to end of line.
    if ((c === "/" && src[i + 1] === "/") || (c === "-" && src[i + 1] === "-")) {
      while (i < src.length && src[i] !== "\n") advance();
      continue;
    }
    // String literal
    if (c === '"') {
      advance();
      let value = "";
      while (i < src.length && src[i] !== '"' && src[i] !== "\n") {
        value += src[i];
        advance();
      }
      if (src[i] !== '"') {
        diagnostics.push({ severity: "error", phase: "syntax", message: "Unterminated string literal.", loc });
      } else {
        advance();
      }
      tokens.push({ kind: "string", value, loc });
      continue;
    }
    // Number (optionally negative, for layout coordinates)
    if (isDigit(c) || (c === "-" && isDigit(src[i + 1] ?? ""))) {
      let value = c;
      advance();
      while (i < src.length && isDigit(src[i])) {
        value += src[i];
        advance();
      }
      // A fraction (layout coordinates such as 100.5); the parser says where it is not allowed.
      if (src[i] === "." && isDigit(src[i + 1] ?? "")) {
        value += ".";
        advance();
        while (i < src.length && isDigit(src[i])) {
          value += src[i];
          advance();
        }
      }
      tokens.push({ kind: "number", value, loc });
      continue;
    }
    // Identifier; a single hyphen between word characters is allowed (e.g. `axi-dma`).
    if (isIdentStart(c)) {
      let value = "";
      while (i < src.length) {
        const ch = src[i];
        if (isIdentChar(ch)) {
          value += ch;
          advance();
        } else if (ch === "-" && isIdentChar(src[i + 1] ?? "") && src[i + 1] !== "-") {
          value += ch;
          advance();
        } else {
          break;
        }
      }
      tokens.push({ kind: "ident", value, loc });
      continue;
    }
    // Punctuation
    const p = PUNCT.find((x) => src.startsWith(x, i));
    if (p) {
      advance(p.length);
      tokens.push({ kind: "punct", value: p, loc });
      continue;
    }

    diagnostics.push({ severity: "error", phase: "syntax", message: `Unexpected character '${c}'.`, loc });
    advance();
  }

  tokens.push({ kind: "eof", value: "", loc: { line, col } });
  return { tokens, diagnostics };
}
