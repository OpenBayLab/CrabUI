import { describe, expect, it } from "vitest";
import { messageMarkdown } from "./messageMarkdown";

describe("Agent message Markdown", () => {
  it("preserves drive and UNC separators in unquoted Windows paths", () => {
    for (const path of [
      "C:\\Users\\Alice\\e2e\\.tmp\\图片\\demo.jpg",
      "D:\\Program Files\\CrabUI\\.crabui\\skills",
      "\\\\server\\share\\.hidden\\_index.md",
    ]) {
      expect(messageMarkdown.renderInline(`[image-region] ${path} -> 图片`))
        .toBe(`[image-region] ${path} -&gt; 图片`);
    }
  });

  it("keeps extended paths and underscores in plain filenames", () => {
    for (const name of ["\\\\?\\C:\\dir\\__init__.py", "\\\\?\\UNC\\server\\share\\.tmp\\a.txt"]) {
      expect(messageMarkdown.renderInline(name)).toBe(name);
    }
  });

  it("leaves code, ordinary escapes and inline formatting intact", () => {
    expect(messageMarkdown.renderInline("**C:\\repo\\.git** and \\*literal\\*"))
      .toBe("<strong>C:\\repo\\.git</strong> and *literal*");
    expect(messageMarkdown.renderInline("`C:\\repo\\.tmp` <img>"))
      .toBe("<code>C:\\repo\\.tmp</code> &lt;img&gt;");
  });
});
