const UNIT_CACHE = new Map<string, Array<[number, number]>>();
const PATH_CACHE = new Map<string, string>();
const MAX_PATH_CACHE = 1200;

function getUnitQuadrant(n: number, steps: number): Array<[number, number]> {
  const key = `${n.toFixed(2)}_${steps}`;
  const hit = UNIT_CACHE.get(key);
  if (hit) return hit;

  const p = 2 / n;
  const pts: Array<[number, number]> = [];
  for (let i = 0; i <= steps; i++) {
    const theta = (Math.PI / 2) * (i / steps);
    const u = Math.pow(Math.cos(theta), p);
    const v = Math.pow(Math.sin(theta), p);
    pts.push([u, v]);
  }
  UNIT_CACHE.set(key, pts);
  return pts;
}

export function buildSuperellipsePath(
  width: number,
  height: number,
  radius: number,
  exponent = 2.85,
  inset = 0
): string {
  const w = width - inset * 2;
  const h = height - inset * 2;
  if (w <= 0 || h <= 0) return "";

  const r = Math.max(0, Math.min(radius, w / 2, h / 2));
  const qKey = `${Math.round(w * 2)}_${Math.round(h * 2)}_${Math.round(r * 2)}_${exponent.toFixed(2)}_${inset.toFixed(2)}`;
  const cached = PATH_CACHE.get(qKey);
  if (cached) return cached;

  const ox = inset;
  const oy = inset;

  if (r < 0.5) {
    return `M${ox.toFixed(2)} ${oy.toFixed(2)}H${(ox + w).toFixed(2)}V${(oy + h).toFixed(2)}H${ox.toFixed(2)}Z`;
  }

  const steps = r > 44 ? 32 : r > 22 ? 24 : 16;
  const quad = getUnitQuadrant(exponent, steps);
  const segs: string[] = [];

  const trCx = ox + w - r;
  const trCy = oy + r;
  for (let i = steps; i >= 0; i--) {
    const [u, v] = quad[i];
    const px = trCx + r * u;
    const py = trCy - r * v;
    segs.push(`${i === steps ? "M" : "L"}${px.toFixed(2)} ${py.toFixed(2)}`);
  }

  const brCx = ox + w - r;
  const brCy = oy + h - r;
  for (let i = 0; i <= steps; i++) {
    if (i === 0 && h - 2 * r < 0.1) continue;
    const [u, v] = quad[i];
    const px = brCx + r * u;
    const py = brCy + r * v;
    segs.push(`L${px.toFixed(2)} ${py.toFixed(2)}`);
  }

  const blCx = ox + r;
  const blCy = oy + h - r;
  for (let i = steps; i >= 0; i--) {
    if (i === steps && w - 2 * r < 0.1) continue;
    const [u, v] = quad[i];
    const px = blCx - r * u;
    const py = blCy + r * v;
    segs.push(`L${px.toFixed(2)} ${py.toFixed(2)}`);
  }

  const tlCx = ox + r;
  const tlCy = oy + r;
  for (let i = 0; i <= steps; i++) {
    if (i === 0 && h - 2 * r < 0.1) continue;
    const [u, v] = quad[i];
    const px = tlCx - r * u;
    const py = tlCy - r * v;
    segs.push(`L${px.toFixed(2)} ${py.toFixed(2)}`);
  }

  segs.push("Z");
  const d = segs.join("");

  if (PATH_CACHE.size >= MAX_PATH_CACHE) {
    const firstKey = PATH_CACHE.keys().next().value;
    if (firstKey !== undefined) PATH_CACHE.delete(firstKey);
  }
  PATH_CACHE.set(qKey, d);
  return d;
}

export function buildBottomSuperellipsePath(
  width: number,
  height: number,
  radius: number,
  exponent = 2.85,
  inset = 0
): string {
  const w = width - inset * 2;
  const h = height - inset * 2;
  if (w <= 0 || h <= 0) return "";

  const r = Math.max(0, Math.min(radius, w / 2, h));
  const qKey = `bot_${Math.round(w * 2)}_${Math.round(h * 2)}_${Math.round(r * 2)}_${exponent.toFixed(2)}_${inset.toFixed(2)}`;
  const cached = PATH_CACHE.get(qKey);
  if (cached) return cached;

  const ox = inset;
  const oy = inset;

  if (r < 0.5) {
    return `M${ox.toFixed(2)} ${oy.toFixed(2)}H${(ox + w).toFixed(2)}V${(oy + h).toFixed(2)}H${ox.toFixed(2)}Z`;
  }

  const steps = r > 44 ? 32 : r > 22 ? 24 : 16;
  const quad = getUnitQuadrant(exponent, steps);
  const segs: string[] = [
    `M${ox.toFixed(2)} ${oy.toFixed(2)}`,
    `H${(ox + w).toFixed(2)}`,
  ];

  const brCx = ox + w - r;
  const brCy = oy + h - r;
  for (let i = 0; i <= steps; i++) {
    const [u, v] = quad[i];
    const px = brCx + r * u;
    const py = brCy + r * v;
    segs.push(`L${px.toFixed(2)} ${py.toFixed(2)}`);
  }

  const blCx = ox + r;
  const blCy = oy + h - r;
  for (let i = steps; i >= 0; i--) {
    if (i === steps && w - 2 * r < 0.1) continue;
    const [u, v] = quad[i];
    const px = blCx - r * u;
    const py = blCy + r * v;
    segs.push(`L${px.toFixed(2)} ${py.toFixed(2)}`);
  }

  segs.push("Z");
  const d = segs.join("");

  if (PATH_CACHE.size >= MAX_PATH_CACHE) {
    const firstKey = PATH_CACHE.keys().next().value;
    if (firstKey !== undefined) PATH_CACHE.delete(firstKey);
  }
  PATH_CACHE.set(qKey, d);
  return d;
}

export function buildBottomSuperellipseRimPath(
  width: number,
  height: number,
  radius: number,
  exponent = 2.85,
  inset = 0
): string {
  const w = width - inset * 2;
  const bottomY = height - inset;
  if (w <= 0 || bottomY <= 0) return "";

  const r = Math.max(0, Math.min(radius, w / 2, bottomY));
  const qKey = `botrim_${Math.round(w * 2)}_${Math.round(bottomY * 2)}_${Math.round(r * 2)}_${exponent.toFixed(2)}_${inset.toFixed(2)}`;
  const cached = PATH_CACHE.get(qKey);
  if (cached) return cached;

  const ox = inset;

  if (r < 0.5) {
    return `M${(ox + w).toFixed(2)} 0V${bottomY.toFixed(2)}H${ox.toFixed(2)}V0`;
  }

  const steps = r > 44 ? 32 : r > 22 ? 24 : 16;
  const quad = getUnitQuadrant(exponent, steps);
  const segs: string[] = [`M${(ox + w).toFixed(2)} 0`];

  const brCx = ox + w - r;
  const brCy = bottomY - r;
  for (let i = 0; i <= steps; i++) {
    const [u, v] = quad[i];
    const px = brCx + r * u;
    const py = brCy + r * v;
    segs.push(`L${px.toFixed(2)} ${py.toFixed(2)}`);
  }

  const blCx = ox + r;
  const blCy = bottomY - r;
  for (let i = steps; i >= 0; i--) {
    if (i === steps && w - 2 * r < 0.1) continue;
    const [u, v] = quad[i];
    const px = blCx - r * u;
    const py = blCy + r * v;
    segs.push(`L${px.toFixed(2)} ${py.toFixed(2)}`);
  }

  segs.push(`L${ox.toFixed(2)} 0`);
  const d = segs.join("");

  if (PATH_CACHE.size >= MAX_PATH_CACHE) {
    const firstKey = PATH_CACHE.keys().next().value;
    if (firstKey !== undefined) PATH_CACHE.delete(firstKey);
  }
  PATH_CACHE.set(qKey, d);
  return d;
}
