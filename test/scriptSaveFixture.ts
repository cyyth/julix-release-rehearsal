export const initialScript = "\ufeffkeep = 7\r\nspeed = 4";
const eightLines = [
  "# Sample script",
  "count = 7",
  "rate = 3",
  "offset = 12",
  "",
  "total = count * rate + offset",
  "mean_rate = total / count",
  'println("sum: ", mean_rate)',
].join("\n");

export const replacements = [
  { kind: "single line", text: "count = 2", eol: "\r\n" },
  { kind: "short replacement", text: "count = 2\nrate = 4", eol: "\r\n" },
  { kind: "eight-line paste", text: eightLines, eol: "\r\n" },
  // The first keystroke removes the last separator before Enter adds a new one.
  { kind: "131-step typing", text: eightLines, eol: "\n" },
] as const;

export const savedBytes = (text: string, eol: string) => `\ufeff${text.replaceAll("\n", eol)}`;
