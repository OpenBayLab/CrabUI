import path from "node:path";
import { expect, it } from "vitest";
import { hostPathToSegments, segmentsToHostAbsPath } from "./fs-helpers";

it("round-trips drive and UNC home folders in the Windows directory picker", () => {
  for (const home of ["C:\\Users\\alice", "\\\\files\\home\\alice"]) {
    const desktop = path.win32.join(home, "Desktop");
    const segments = hostPathToSegments(desktop, path.win32);
    expect(segmentsToHostAbsPath(segments, home, path.win32)).toBe(desktop);
    expect(segmentsToHostAbsPath([], home, path.win32)).toBe(path.win32.parse(home).root);
  }
  expect(() => segmentsToHostAbsPath(["nested\\folder"], "C:\\Users\\alice", path.win32))
    .toThrow("Invalid host directory segment");
});
