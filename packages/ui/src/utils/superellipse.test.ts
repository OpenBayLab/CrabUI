import { describe, expect, it } from "vitest";
import {
  buildBottomSuperellipsePath,
  buildBottomSuperellipseRimPath,
  buildSuperellipsePath,
} from "./superellipse";

describe("superellipse path builders", () => {
  it("builds valid closed 4-corner Lamé superellipse paths and handles degenerate dimensions", () => {
    expect(buildSuperellipsePath(0, 100, 24)).toBe("");
    expect(buildSuperellipsePath(100, 0, 24)).toBe("");
    expect(buildSuperellipsePath(200, 120, 0)).toBe("M0.00 0.00H200.00V120.00H0.00Z");

    const path = buildSuperellipsePath(840, 524, 24, 2.85, 0);
    expect(path.startsWith("M")).toBe(true);
    expect(path.endsWith("Z")).toBe(true);
    expect(path).toContain("840.00 24.00");
    expect(path).toContain("840.00 500.00");
    expect(path).toContain("0.00 500.00");
  });

  it("matches full superellipse bottom corners with flat top edge in buildBottomSuperellipsePath", () => {
    const bodyW = 640;
    const headerH = 46;
    const bodyH = 520;
    const fullH = headerH + bodyH;
    const radius = 24;

    const fullPath = buildSuperellipsePath(bodyW, fullH, radius, 2.85, 0);
    const bottomPath = buildBottomSuperellipsePath(bodyW, bodyH, radius, 2.85, 0);

    expect(bottomPath.startsWith("M0.00 0.00H640.00")).toBe(true);
    expect(bottomPath.endsWith("Z")).toBe(true);

    const midAngle = Math.PI / 4;
    const p = 2 / 2.85;
    const u = Math.pow(Math.cos(midAngle), p);
    const v = Math.pow(Math.sin(midAngle), p);
    const expectedBrX = (bodyW - radius + radius * u).toFixed(2);
    const expectedBrYBody = (bodyH - radius + radius * v).toFixed(2);
    const expectedBrYFull = (fullH - radius + radius * v).toFixed(2);

    expect(fullPath).toContain(`${expectedBrX} ${expectedBrYFull}`);
    expect(bottomPath).toContain(`${expectedBrX} ${expectedBrYBody}`);
  });

  it("produces an open U-shaped rim path aligned with full SurfaceBox rim inset", () => {
    const bodyW = 640;
    const bodyH = 520;
    const rimWidth = 1.05;
    const inset = rimWidth * 0.5;
    const rimRadius = Math.max(1, 24 - inset);

    const rim = buildBottomSuperellipseRimPath(bodyW, bodyH, rimRadius, 2.85, inset);
    expect(rim.startsWith(`M${(bodyW - inset).toFixed(2)} 0`)).toBe(true);
    expect(rim.endsWith(`L${inset.toFixed(2)} 0`)).toBe(true);
    expect(rim.endsWith("Z")).toBe(false);
    expect(rim).toContain(`${(bodyW - inset).toFixed(2)} ${(bodyH - inset - rimRadius).toFixed(2)}`);
    expect(rim).toContain(`${(inset + rimRadius - rimRadius).toFixed(2)} ${(bodyH - inset - rimRadius).toFixed(2)}`);
  });
});
