import { expect, it } from "vitest";
import { hostPathKey, joinHostPath } from "./hostPath";
import { buildHarnessAutoSetupPrompt } from "./apps/settings/harnessSetupPrompt";

it("keeps native separators in workspace names and setup prompts", () => {
  expect(joinHostPath("C:\\", "新目录")).toBe("C:\\新目录");
  expect(joinHostPath("D:/项目", "workspaces", "a b")).toBe("D:\\项目\\workspaces\\a b");
  expect(joinHostPath("\\\\server\\share\\", "a")).toBe("\\\\server\\share\\a");
  expect(joinHostPath("/home/a\\b/", "c")).toBe("/home/a\\b/c");
  expect(buildHarnessAutoSetupPrompt({ dataRoot: "C:\\", locale: "zh-CN" }))
    .toContain("C:\\configs\\harnesses.yaml");
});

it("normalizes Windows data roots for exact and nested comparisons", () => {
  const root = hostPathKey("C:\\Data\\");
  expect(hostPathKey("c:/data")).toBe(root);
  expect(hostPathKey("C:\\data\\child").startsWith(root + "/")).toBe(true);
  expect(hostPathKey("C:\\database").startsWith(root + "/")).toBe(false);
  expect(hostPathKey("/data/A")).not.toBe(hostPathKey("/data/a"));
});
