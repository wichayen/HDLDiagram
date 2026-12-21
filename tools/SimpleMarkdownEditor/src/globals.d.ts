// Globals from static/markdown.js (and the libraries it loads from /lib).

export interface DiagramResult {
  html?: string;
  error?: string;
}

export interface HdlReply {
  svg: string | null;
  diagnostics: { severity: string; message: string; line: number }[];
}

export interface DiagramOptions {
  dark: boolean;
  renderHdl: (source: string) => Promise<HdlReply>;
}

export interface MdRender {
  render(text: string): { html: string; sources: string[] };
  callouts(root: HTMLElement, folds?: Map<string, boolean>): void;
  fillDiagrams(
    root: HTMLElement,
    sources: string[],
    opts: DiagramOptions & { previous: unknown; onShow?: (el: HTMLElement, kind: string, src: string, failed: boolean) => void },
  ): Promise<unknown>;
  diagram(kind: string, src: string, opts: DiagramOptions): Promise<DiagramResult>;
  peekDiagram(kind: string, src: string, dark: boolean): DiagramResult | undefined;
  docUrl(path: string): string;
  setDocBase(base: string): void;
  /** A block kind drawn by the page: ```kind blocks show draw(source), an HTML string. */
  addKind(kind: string, draw: (source: string) => string): void;
}

declare global {
  interface Window {
    mdRender: MdRender;
    DOMPurify: typeof import("dompurify").default;
  }
}
