export function initialGuestPath(files: string[], requested: string | null) {
  if (requested === null) return { path: files[0] ?? null, unavailable: false };
  return files.includes(requested) ? { path: requested, unavailable: false } : { path: null, unavailable: true };
}

export function parseScalarInput(input: string): { name: string; value: number } | null {
  const match = /^([A-Za-z][A-Za-z0-9_]{0,62})\s*=\s*([+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?)$/.exec(
    input.trim(),
  );
  if (!match || match[1] === "ans") return null;
  const value = Number(match[2]);
  if (!Number.isFinite(value) || (Number.isInteger(value) && !Number.isSafeInteger(value))) return null;
  return { name: match[1], value };
}
