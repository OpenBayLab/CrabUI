function isWindowsPath(root: string): boolean {
  return /^(?:[a-z]:[\\/]|\\\\)/i.test(root);
}

export function joinHostPath(root: string, ...parts: string[]): string {
  const windows = isWindowsPath(root);
  const base = windows ? root.replace(/\//g, "\\").replace(/\\+$/, "") : root.replace(/\/+$/, "");
  return [base, ...parts].join(windows ? "\\" : "/");
}

export function hostPathKey(value: string): string {
  const normalized = isWindowsPath(value) ? value.replace(/\\/g, "/").toLowerCase() : value;
  return normalized.replace(/\/+$/, "");
}
