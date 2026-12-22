// The TOML of a Board's file (`.julix/boards/<file>.toml`, in a hub `.paperboat/julix/boards/`): `parseToml` reads what TOML 1.0 has (tables, arrays of
// tables, dotted keys, inline tables, every kind of string, numbers, dates as the text they are), so a file edited by
// hand reads as it is; `writeBoard` writes a Board in the layout the design shows. It is here, not a package, because the
// server runs with none (scripts/pack.sh): the page's own TOML reader is the kit's, and is not in the server's tarball.
import type { Board, BoardCard } from "../shared/boards.ts";

/** A file that isn't TOML, with the line it stopped at. */
export class TomlError extends Error {}

type Table = { [key: string]: unknown };
const table = (): Table => Object.create(null);

const BARE = /[A-Za-z0-9_-]/;
const ESCAPES: Record<string, string> = {
  b: "\b",
  t: "\t",
  n: "\n",
  f: "\f",
  r: "\r",
  e: "\x1b",
  '"': '"',
  "\\": "\\",
};

export function parseToml(src: string): Table {
  const s = src.replace(/^\uFEFF/, "");
  let i = 0;
  const line = () => s.slice(0, i).split("\n").length;
  const bad = (why: string): never => {
    throw new TomlError(`line ${line()}: ${why}`);
  };
  const blank = () => {
    while (i < s.length && (s[i] === " " || s[i] === "\t")) i++;
  };
  const comment = () => {
    if (s[i] !== "#") return;
    while (i < s.length && s[i] !== "\n") {
      const c = s.charCodeAt(i);
      if ((c < 0x20 && c !== 9 && c !== 13) || c === 0x7f) bad("a comment can't hold a control character");
      i++;
    }
  };
  /** Blanks, comments and newlines (between lines, and inside an array). */
  const skip = () => {
    for (;;) {
      blank();
      comment();
      if (s[i] === "\r" && s[i + 1] === "\n") i++;
      if (s[i] === "\n") i++;
      else return;
    }
  };
  const eol = () => {
    blank();
    comment();
    if (s[i] === "\r" && s[i + 1] === "\n") i++;
    if (i < s.length && s[i] !== "\n") bad("something follows the value on its line");
  };

  const backslash = (multi: boolean): string => {
    // s[i] is the backslash
    const c = s[i + 1];
    if (c === undefined) return bad("a string isn't closed");
    if (multi && /[ \t\r\n]/.test(c)) {
      // a backslash at the end of a line takes the line break and the blanks after it
      let j = i + 1;
      while (s[j] === " " || s[j] === "\t" || s[j] === "\r") j++;
      if (s[j] !== "\n") bad("a backslash in a string needs an escape after it");
      while (/[ \t\r\n]/.test(s[j] ?? "x")) j++;
      i = j;
      return "";
    }
    if (c in ESCAPES) {
      i += 2;
      return ESCAPES[c];
    }
    const digits = c === "u" ? 4 : c === "U" ? 8 : c === "x" ? 2 : 0;
    if (!digits) return bad(`\\${c} isn't an escape`);
    const hex = s.slice(i + 2, i + 2 + digits);
    const n = Number.parseInt(hex, 16);
    if (hex.length !== digits || !/^[0-9a-fA-F]+$/.test(hex) || n > 0x10ffff || (n >= 0xd800 && n < 0xe000))
      return bad(`\\${c}${hex} isn't a character`);
    i += 2 + digits;
    return String.fromCodePoint(n);
  };
  const basic = (): string => {
    i++; // "
    let out = "";
    for (;;) {
      const c = s[i];
      if (c === undefined || c === "\n") return bad("a string isn't closed on its line");
      if (c === '"') {
        i++;
        return out;
      }
      if (c === "\\") out += backslash(false);
      else {
        const k = s.charCodeAt(i);
        if ((k < 0x20 && k !== 9) || k === 0x7f) bad("a string can't hold a control character; write it as an escape");
        out += c;
        i++;
      }
    }
  };
  const literal = (): string => {
    const end = s.indexOf("'", i + 1);
    const nl = s.indexOf("\n", i + 1);
    if (end < 0 || (nl >= 0 && nl < end)) return bad("a string isn't closed on its line");
    const out = s.slice(i + 1, end);
    i = end + 1;
    return out;
  };
  const multi = (q: '"' | "'"): string => {
    i += 3;
    if (s[i] === "\r" && s[i + 1] === "\n") i++;
    if (s[i] === "\n") i++;
    let out = "";
    for (;;) {
      if (i >= s.length) return bad("a string isn't closed");
      if (s.startsWith(q.repeat(3), i)) {
        let extra = 0; // up to two more quotes belong to the text
        while (s[i + 3 + extra] === q && extra < 2) extra++;
        i += 3 + extra;
        return out + q.repeat(extra);
      }
      if (q === '"' && s[i] === "\\") out += backslash(true);
      else out += s[i++];
    }
  };

  const key = (): string[] => {
    const path: string[] = [];
    for (;;) {
      blank();
      if (s[i] === '"') path.push(basic());
      else if (s[i] === "'") path.push(literal());
      else {
        const from = i;
        while (i < s.length && BARE.test(s[i])) i++;
        if (i === from) bad("a key is expected");
        path.push(s.slice(from, i));
      }
      blank();
      if (s[i] !== ".") return path;
      i++;
    }
  };

  const bare = (): unknown => {
    const from = i;
    while (i < s.length && !/[\s,\]}#]/.test(s[i])) i++;
    let t = s.slice(from, i);
    // a date and time may have a space between them
    if (/^\d{4}-\d\d-\d\d$/.test(t) && /^ \d\d:\d\d/.test(s.slice(i, i + 6))) {
      const m = /^ \d\d:\d\d(:\d\d(\.\d+)?)?(Z|[+-]\d\d:\d\d)?/.exec(s.slice(i));
      if (m) {
        t += m[0];
        i += m[0].length;
      }
    }
    if (t === "true") return true;
    if (t === "false") return false;
    if (/^[+-]?(0|[1-9](_?\d)*)$/.test(t)) return Number(t.replace(/_/g, ""));
    if (/^0x[0-9a-fA-F](_?[0-9a-fA-F])*$/.test(t)) return Number.parseInt(t.slice(2).replace(/_/g, ""), 16);
    if (/^0o[0-7](_?[0-7])*$/.test(t)) return Number.parseInt(t.slice(2).replace(/_/g, ""), 8);
    if (/^0b[01](_?[01])*$/.test(t)) return Number.parseInt(t.slice(2).replace(/_/g, ""), 2);
    if (/^[+-]?(0|[1-9](_?\d)*)(\.\d(_?\d)*)?([eE][+-]?\d(_?\d)*)?$/.test(t)) return Number(t.replace(/_/g, ""));
    if (/^[+-]?inf$/.test(t)) return t[0] === "-" ? -Infinity : Infinity;
    if (/^[+-]?nan$/.test(t)) return Number.NaN;
    if (
      /^\d{4}-\d\d-\d\d([Tt ]\d\d:\d\d(:\d\d(\.\d+)?)?([Zz]|[+-]\d\d:\d\d)?)?$/.test(t) ||
      /^\d\d:\d\d(:\d\d(\.\d+)?)?$/.test(t)
    )
      return t;
    return bad(t ? `${t} isn't a value` : "a value is expected");
  };

  const set = (into: Table, path: string[], v: unknown) => {
    let t = into;
    for (const k of path.slice(0, -1)) {
      if (t[k] === undefined) t[k] = table();
      const next = t[k];
      if (typeof next !== "object" || next === null || Array.isArray(next)) bad(`${k} is a value, not a table`);
      t = next as Table;
    }
    const last = path[path.length - 1];
    if (last in t) bad(`${path.join(".")} is set twice`);
    t[last] = v;
  };

  const value = (depth = 0): unknown => {
    if (depth > 32) bad("too deep");
    const c = s[i];
    if (c === '"') return s.startsWith('"""', i) ? multi('"') : basic();
    if (c === "'") return s.startsWith("'''", i) ? multi("'") : literal();
    if (c === "[") {
      i++;
      const out: unknown[] = [];
      for (;;) {
        skip();
        if (s[i] === "]") {
          i++;
          return out;
        }
        out.push(value(depth + 1));
        skip();
        if (s[i] === ",") i++;
        else if (s[i] !== "]") bad("a comma or ] is expected in a list");
      }
    }
    if (c === "{") {
      i++;
      const out = table();
      blank();
      if (s[i] === "}") {
        i++;
        return out;
      }
      for (;;) {
        const path = key();
        blank();
        if (s[i] !== "=") bad("= is expected after a key");
        i++;
        blank();
        set(out, path, value(depth + 1));
        blank();
        if (s[i] === ",") {
          i++;
          blank();
        } else if (s[i] === "}") {
          i++;
          return out;
        } else bad("a comma or } is expected in an inline table");
      }
    }
    return bare();
  };

  const root = table();
  const defined = new Set<Table>();
  let here = root;
  /** The table at `path` from the root, made on the way; an array of tables gives its last. */
  const walk = (path: string[]): Table => {
    let t = root;
    for (const k of path) {
      if (t[k] === undefined) t[k] = table();
      let next = t[k];
      if (Array.isArray(next)) next = next[next.length - 1];
      if (typeof next !== "object" || next === null) bad(`${k} is a value, not a table`);
      t = next as Table;
    }
    return t;
  };
  for (;;) {
    skip();
    if (i >= s.length) return root;
    if (s.startsWith("[[", i)) {
      i += 2;
      const path = key();
      blank();
      if (!s.startsWith("]]", i)) bad("]] is expected to close the table's name");
      i += 2;
      const parent = walk(path.slice(0, -1));
      const name = path[path.length - 1];
      if (parent[name] === undefined) parent[name] = [];
      const list = parent[name];
      if (!Array.isArray(list)) bad(`${path.join(".")} isn't a list of tables`);
      here = table();
      (list as Table[]).push(here);
      defined.add(here);
    } else if (s[i] === "[") {
      i++;
      const path = key();
      blank();
      if (s[i] !== "]") bad("] is expected to close the table's name");
      i++;
      here = walk(path);
      if (defined.has(here)) bad(`[${path.join(".")}] is there twice`);
      defined.add(here);
    } else {
      const path = key();
      blank();
      if (s[i] !== "=") bad("= is expected after a key");
      i++;
      blank();
      set(here, path, value());
    }
    eol();
  }
}

/** A string with each unpaired surrogate (which TOML can't hold) made U+FFFD. */
const wellFormed = (v: string) =>
  v.replace(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, "\ufffd");

const quote = (v: string) =>
  `"${wellFormed(v)
    // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what this escapes
    .replace(/[\\"\x00-\x1f\x7f]/g, (c) => {
      const short: Record<string, string> = {
        "\\": "\\\\",
        '"': '\\"',
        "\b": "\\b",
        "\t": "\\t",
        "\n": "\\n",
        "\f": "\\f",
        "\r": "\\r",
      };
      return short[c] ?? `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`;
    })}"`;

/** The lines of a card's table, in the order the design shows. */
function cardLines(c: BoardCard): string[] {
  const out = ["[[card]]", `id = ${quote(c.id)}`, `kind = ${quote(c.kind)}`];
  if (c.script !== undefined) out.push(`script = ${quote(c.script)}`);
  if (c.figure !== undefined) out.push(`figure = ${c.figure}`);
  if (c.plot !== undefined) out.push(`plot = ${c.plot}`);
  if (c.run !== undefined) out.push(`run = ${quote(c.run)}`);
  if (c.name !== undefined) out.push(`name = ${quote(c.name)}`);
  if (c.show !== undefined) out.push(`show = ${quote(c.show)}`);
  out.push(`size = ${quote(c.size)}`);
  if (c.at) out.push(`at = [${c.at[0]}, ${c.at[1]}]`);
  if (c.span) out.push(`span = [${c.span[0]}, ${c.span[1]}]`);
  if (c.pinned !== undefined) out.push(`pinned = ${quote(c.pinned)}`);
  return out;
}

/** A Board as the text of its file. */
export function writeBoard(b: Board): string {
  return `${[`name = ${quote(b.name)}`, `columns = ${b.columns}`, ...b.cards.flatMap((c) => ["", ...cardLines(c)])].join("\n")}\n`;
}
