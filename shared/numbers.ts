// A variable's numbers as they cross JSON, and as Julia shows them (the Workspace panel's table, a Board's card, the
// editor's result chips). JSON has no NaN or ±Infinity (JSON.stringify turns them into null), and a double holds an
// integer exactly only up to 2^53: so a number that is neither finite nor safe goes as text, "NaN", "Inf", "-Inf" or
// an integer's digits.

/** A number as the server sends it and a pinned card keeps it: a JSON number, or its text when JSON can't hold it. */
export type Num = number | string;

const SPECIAL = new Set(["NaN", "Inf", "-Inf"]);

/** What values.jl printed for one number, as a `Num`: NaN, Inf, -Inf and an integer past 2^53 stay text. */
export function readNum(token: string): Num {
  if (SPECIAL.has(token)) return token;
  const x = Number(token);
  if (/^-?\d+$/.test(token) && !Number.isSafeInteger(x)) return token;
  return x;
}

/** Whether `x` is a `Num` as a file or the server can hold it (null: a pin from before they were text, NaN or ±Inf). */
export const isNum = (x: unknown): x is Num | null =>
  x === null || typeof x === "number" || (typeof x === "string" && (SPECIAL.has(x) || /^-?\d+$/.test(x)));

/** A `Num` as a JS number (an integer past 2^53 rounded). A null, from a pin written before NaN and ±Inf were text, is
 *  NaN: that it was not finite is all the file kept. */
export function toNumber(x: Num | null): number {
  if (typeof x === "number") return x;
  if (x === "Inf") return Number.POSITIVE_INFINITY;
  if (x === "-Inf") return Number.NEGATIVE_INFINITY;
  return x === null ? Number.NaN : Number(x);
}
const asNumbers = new WeakMap<readonly (Num | null)[], number[]>();
/** A list of `Num`s as JS numbers; the same list gives the same array again (a graph that is drawn again sees no change). */
export function toNumbers(xs: readonly (Num | null)[]): number[] {
  const known = asNumbers.get(xs);
  if (known) return known;
  const out = xs.map(toNumber);
  asNumbers.set(xs, out);
  return out;
}

const finite = new WeakMap<readonly (Num | null)[], { times: number[]; values: number[] }>();
/** A channel's samples that are numbers, for a graph: a NaN or Inf (a missing value) is left out, as one would poison
 *  the graph's whole range. The same channel gives the same samples again. */
export function finiteSamples(
  t: readonly (Num | null)[],
  y: readonly (Num | null)[],
): { times: number[]; values: number[] } {
  const known = finite.get(y);
  if (known) return known;
  const times: number[] = [];
  const values: number[] = [];
  for (let i = 0; i < Math.min(t.length, y.length); i++) {
    const [a, b] = [toNumber(t[i]), toNumber(y[i])];
    if (!Number.isFinite(a) || !Number.isFinite(b)) continue;
    times.push(a);
    values.push(b);
  }
  const out = { times, values };
  finite.set(y, out);
  return out;
}

/** The element type a variable's type names: Float64 of Vector{Float64}, Int64 of UnitRange{Int64}, Bool of a
 *  BitVector; else the type itself. */
export function elementType(type: string): string {
  if (/^(Base\.)?Bit(Vector|Matrix|Array)\b/.test(type)) return "Bool";
  return /\{([^,{}]+)/.exec(type)?.[1].trim() ?? type;
}

const INTEGER = /^(U?Int(8|16|32|64|128)?|BigInt)$/;

/** The shortest decimal digits of a float and its decimal exponent: 0.00012 is "12" and -4. `bits`: 32 for a Float32
 *  (the shortest that is the same Float32, not the Float64's 17 digits). */
function shortest(x: number, bits: 32 | 64): { digits: string; exp: number } {
  let s = x.toExponential();
  if (bits === 32) {
    for (let p = 0; p < 9; p++) {
      const t = x.toExponential(p);
      if (Math.fround(Number(t)) === x) {
        s = t;
        break;
      }
    }
  }
  const [m, e] = s.split("e");
  return { digits: m.replace(".", "").replace(/0+$/, "") || "0", exp: Number(e) };
}

/** A float as Julia's `show` prints it: the shortest digits that read back the same, "1.0e20" from 1e6 up and
 *  "1.0e-5" below 1e-4, "-0.0", NaN, Inf and -Inf. `compact`: as `show` does with `:compact => true`, at most 6
 *  significant digits (0.9386562311243736 is 0.938656): a glance at a value, as a chip says it. */
export function showFloat(x: number, bits: 32 | 64 = 64, compact = false): string {
  if (Number.isNaN(x)) return "NaN";
  if (!Number.isFinite(x)) return x > 0 ? "Inf" : "-Inf";
  if (x === 0) return Object.is(x, -0) ? "-0.0" : "0.0";
  const sign = x < 0 ? "-" : "";
  const { digits, exp } = shortest(compact ? Number(Math.abs(x).toPrecision(6)) : Math.abs(x), compact ? 64 : bits);
  if (exp < -4 || exp >= 6) return `${sign}${digits[0]}.${digits.slice(1) || "0"}e${exp}`;
  if (exp < 0) return `${sign}0.${"0".repeat(-exp - 1)}${digits}`;
  const whole = digits.slice(0, exp + 1).padEnd(exp + 1, "0");
  return `${sign}${whole}.${digits.slice(exp + 1) || "0"}`;
}

/** A variable's number as Julia prints it, by its element type (`elementType`): an integer type exactly, a Bool as
 *  true or false, a Float32 as its own shortest digits, anything else as a Float64 (`compact`: at most 6 digits). */
export function showNum(x: Num | null, of: string, compact = false): string {
  if (x === null) return "NaN";
  if (typeof x === "string") return x;
  if (of === "Bool") return x ? "true" : "false";
  if (INTEGER.test(of) && Number.isInteger(x)) return BigInt(x).toString();
  return showFloat(x, of === "Float32" ? 32 : 64, compact);
}

/** What the variable editor holds: a number, a vector or a matrix, as numbers (the kit's grid: JS doubles). */
export type Grid = number | number[] | number[][];

const asGrid = (x: Num | readonly Num[] | readonly (readonly Num[])[]): (readonly Num[])[] => {
  if (!Array.isArray(x)) return [[x as Num]];
  return Array.isArray(x[0]) ? (x as (readonly Num[])[]) : (x as Num[]).map((v) => [v]);
};

/** What the editor changed, as the server takes it: a `Num` for each cell. The editor holds JS doubles, which have no
 *  NaN or Inf in JSON and an integer past 2^53 only rounded, so a cell that holds what it held (the double of its
 *  `was`) goes back as that `Num` and is never read from its double: NaN, Inf, -Inf and Int64's typemax stay what they
 *  are. A cell the editor moved (a row dropped, a column added) is found by its value, where that says which it was;
 *  one that was typed is its number (NaN, Inf and -Inf as text). `was`: the values the editor opened on. */
export function exactCells(
  edited: Grid,
  was: Num | readonly Num[] | readonly (readonly Num[])[],
): Num | Num[] | Num[][] {
  const old = asGrid(was);
  const same = (a: number, b: number) => Object.is(a, b) || a === b;
  const byValue = new Map<number, Num | null>(); // a double that is one `Num` only (null: it is several)
  for (const row of old)
    for (const x of row) {
      const d = toNumber(x);
      byValue.set(d, byValue.has(d) && byValue.get(d) !== x ? null : x);
    }
  const typed = (n: number): Num => (Number.isFinite(n) ? n : Number.isNaN(n) ? "NaN" : n > 0 ? "Inf" : "-Inf");
  const cell = (n: number, r: number, c: number): Num => {
    const at = old[r]?.[c];
    if (at !== undefined && same(toNumber(at), n)) return at;
    const found = byValue.get(n);
    return found ?? typed(n);
  };
  if (typeof edited === "number") return cell(edited, 0, 0);
  if (Array.isArray(edited[0])) return (edited as number[][]).map((row, r) => row.map((n, c) => cell(n, r, c)));
  return (edited as number[]).map((n, r) => cell(n, r, 0));
}
