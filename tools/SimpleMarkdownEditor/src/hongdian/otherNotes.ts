// Links from other notes ([[Note#Heading]]) to a renamed heading. Renames are collected while
// the user types and written to the other notes in one go (flush), so a heading typed letter by
// letter is one update there.
import { scan } from "./headings";
import { applyEdits, linkKey, renameLinks } from "./links";

/** What the updater needs from the vault (Obsidian's, or a test's). */
export interface VaultAccess {
  /** Paths of the notes that link to `path`. */
  linkingNotes(path: string): string[];
  /** The path a link's note part leads to from `source`, or null. */
  resolve(linkpath: string, source: string): string | null;
  /** Rewrites a note's text. */
  process(path: string, fn: (text: string) => string): Promise<void>;
}

export class OtherNoteLinks {
  /** Note path → (link key of a heading's text before the first rename → its newest text). */
  private pending = new Map<string, Map<string, string>>();

  constructor(private vault: VaultAccess) {}

  get waiting(): boolean {
    return this.pending.size > 0;
  }

  add(note: string, renames: Map<string, string>) {
    const map = this.pending.get(note) ?? new Map<string, string>();
    for (const [oldKey, text] of renames) {
      // Renamed again: the links still have the first text, which now leads to the newest.
      let first = oldKey;
      for (const [k, t] of map) {
        if (linkKey(t) === oldKey) {
          first = k;
          break;
        }
      }
      if (linkKey(text) === first) map.delete(first);
      else map.set(first, text);
    }
    if (map.size) this.pending.set(note, map);
    else this.pending.delete(note);
  }

  /** Writes the collected renames to the notes that link to them. Returns the notes changed. */
  async flush(): Promise<number> {
    const jobs = [...this.pending];
    this.pending.clear();
    let changed = 0;
    for (const [note, renames] of jobs) {
      for (const source of this.vault.linkingNotes(note)) {
        if (source === note) continue; // the note's own links were updated as it was edited
        await this.vault.process(source, (text) => {
          const edits = renameLinks(text, renames, (p) => p !== "" && this.vault.resolve(p, source) === note, scan(text).skip);
          if (edits.length) changed++;
          return applyEdits(text, edits);
        });
      }
    }
    return changed;
  }
}
