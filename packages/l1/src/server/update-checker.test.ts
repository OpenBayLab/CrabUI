import crypto from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { SystemUpdateInfo } from "@crabui/shell-bridge";
import { afterEach, describe, expect, it } from "vitest";
import { createObjectRuntime, type ObjectRuntime } from "../object-runtime/index";
import {
  compareSemver,
  createReleaseUpdateChecker,
  normalizeSemverString,
} from "./update-checker";

const MAIN_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "..",
  ".."
);
const ASSETS_ROOT = path.join(MAIN_ROOT, "assets");

const activeObjectRuntimes: ObjectRuntime[] = [];

afterEach(async () => {
  while (activeObjectRuntimes.length > 0) {
    const rt = activeObjectRuntimes.pop();
    if (rt) {
      await rt.close();
    }
  }
});

describe("GitHub Releases formal SemVer update checker", () => {
  it("normalizes pure SemVer and compares pre-release vs formal precedence", () => {
    expect(normalizeSemverString("0.1.0")).toBe("0.1.0");
    expect(normalizeSemverString("v0.1.0")).toBe("0.1.0");
    expect(normalizeSemverString("0.1.0-beta.2")).toBe("0.1.0-beta.2");
    expect(normalizeSemverString("invalid")).toBeNull();

    expect(compareSemver("0.1.0", "0.1.0-beta.2")).toBe(1);
    expect(compareSemver("0.1.0-beta.2", "0.1.0-beta.1")).toBe(1);
    expect(compareSemver("0.1.0", "0.1.0")).toBe(0);
    expect(compareSemver("0.1.0", "0.2.0")).toBe(-1);
  });

  it("keeps a verified release across outages and malformed responses, then recovers", async () => {
    const objectRuntime = createObjectRuntime({
      dataRoot: path.join(MAIN_ROOT, ".tmp", "vitest-update-checker", crypto.randomUUID()),
      assetsRoot: ASSETS_ROOT,
    });
    await objectRuntime.init();
    activeObjectRuntimes.push(objectRuntime);
    let reply = () => Response.json({ tag_name: "v1.1.0" });
    const checker = createReleaseUpdateChecker({
      objectRuntime,
      currentVersion: "1.0.0",
      apiUrl: "https://example.invalid/latest",
      fetchImpl: async () => reply(),
    });
    try {
      const verified = await checker.checkNow();
      expect(verified?.latest_version).toBe("1.1.0");
      for (const failure of [
        () => { throw new TypeError("offline"); },
        () => new Response(null, { status: 503 }),
        () => new Response("invalid json"),
        () => Response.json(null),
      ]) {
        reply = failure;
        expect(await checker.checkNow()).toEqual(verified);
      }
      reply = () => Response.json({ tag_name: "v1.2.0" });
      expect((await checker.checkNow())?.latest_version).toBe("1.2.0");
      reply = () => new Response(null, { status: 404 });
      expect(await checker.checkNow()).toBeNull();
    } finally {
      checker.close();
    }
  });

  it("throttles with 6h cache, sends If-None-Match ETag on 304, backs off on 403/429, ignores pre-releases, and clears badge after upgrade", async () => {
    const dataRoot = path.join(
      MAIN_ROOT,
      ".tmp",
      "vitest-update-checker",
      crypto.randomUUID()
    );
    const objectRuntime = createObjectRuntime({
      dataRoot,
      assetsRoot: ASSETS_ROOT,
    });
    await objectRuntime.init();
    activeObjectRuntimes.push(objectRuntime);

    let fakeNow = 1_700_000_000_000;
    const seenIfNoneMatch: Array<string | null> = [];
    let nextResponseFactory: () => Response = () =>
      new Response(
        JSON.stringify({
          tag_name: "0.1.0",
          html_url: "https://github.com/OpenBayLab/CrabUI/releases/tag/0.1.0",
          draft: false,
          prerelease: false,
        }),
        {
          status: 200,
          headers: {
            "content-type": "application/json",
            etag: 'W/"rel-010"',
          },
        }
      );

    const fakeFetch: typeof fetch = async (_input, init) => {
      const hdrs = new Headers(init?.headers);
      seenIfNoneMatch.push(hdrs.get("If-None-Match"));
      return nextResponseFactory();
    };

    const events: Array<SystemUpdateInfo | null> = [];
    const checker1 = createReleaseUpdateChecker({
      objectRuntime,
      currentVersion: "0.1.0-beta.2",
      apiUrl: "https://api.github.com/repos/OpenBayLab/CrabUI/releases/latest",
      now: () => fakeNow,
      fetchImpl: fakeFetch,
      onUpdateInfoChanged: (info) => events.push(info),
    });

    await checker1.init();
    await expect.poll(() => checker1.getUpdateInfo()).toEqual({
      current_version: "0.1.0-beta.2",
      latest_version: "0.1.0",
      release_url: "https://github.com/OpenBayLab/CrabUI/releases/tag/0.1.0",
    });
    expect(seenIfNoneMatch).toEqual([null]);
    expect(events).toHaveLength(1);
    checker1.close();

    // 6 小时缓存有效期内再次启动不发起任何网络请求，直接从本地缓存恢复提示
    fakeNow += 2 * 60 * 60 * 1000;
    const checkerCached = createReleaseUpdateChecker({
      objectRuntime,
      currentVersion: "0.1.0-beta.2",
      apiUrl: "https://api.github.com/repos/OpenBayLab/CrabUI/releases/latest",
      now: () => fakeNow,
      fetchImpl: fakeFetch,
    });
    await checkerCached.init();
    expect(seenIfNoneMatch).toHaveLength(1);
    expect(checkerCached.getUpdateInfo()?.latest_version).toBe("0.1.0");
    checkerCached.close();

    // 超过 6 小时后携带 If-None-Match 请求，304 保持现有状态并刷新检测时间戳
    fakeNow += 5 * 60 * 60 * 1000;
    nextResponseFactory = () => new Response(null, { status: 304 });
    const checker304 = createReleaseUpdateChecker({
      objectRuntime,
      currentVersion: "0.1.0-beta.2",
      apiUrl: "https://api.github.com/repos/OpenBayLab/CrabUI/releases/latest",
      now: () => fakeNow,
      fetchImpl: fakeFetch,
    });
    await checker304.init();
    await expect.poll(() => seenIfNoneMatch.length).toBe(2);
    expect(seenIfNoneMatch[1]).toBe('W/"rel-010"');
    expect(checker304.getUpdateInfo()?.latest_version).toBe("0.1.0");
    checker304.close();

    // 用户升级到 0.1.0 后启动立即消除更新标识
    const checkerUpgraded = createReleaseUpdateChecker({
      objectRuntime,
      currentVersion: "0.1.0",
      apiUrl: "https://api.github.com/repos/OpenBayLab/CrabUI/releases/latest",
      now: () => fakeNow,
      fetchImpl: fakeFetch,
    });
    await checkerUpgraded.init();
    expect(checkerUpgraded.getUpdateInfo()).toBeNull();
    checkerUpgraded.close();

    // 遇到 403 限流响应时记录 X-RateLimit-Reset 退避时间戳且静默不抛错
    fakeNow += 7 * 60 * 60 * 1000;
    const resetSec = Math.floor((fakeNow + 2 * 60 * 60 * 1000) / 1000);
    nextResponseFactory = () =>
      new Response(JSON.stringify({ message: "API rate limit exceeded" }), {
        status: 403,
        headers: {
          "x-ratelimit-reset": String(resetSec),
        },
      });
    const checkerRateLimited = createReleaseUpdateChecker({
      objectRuntime,
      currentVersion: "0.1.0-beta.2",
      apiUrl: "https://api.github.com/repos/OpenBayLab/CrabUI/releases/latest",
      now: () => fakeNow,
      fetchImpl: fakeFetch,
    });
    await checkerRateLimited.checkNow();
    const savedCache = await objectRuntime.readUpdateCheckCache();
    expect(savedCache.backoff_until_ms).toBe(resetSec * 1000);
    expect(await checkerRateLimited.checkManual()).toBe("limited");
    checkerRateLimited.close();

    // 即使远端误返 prerelease 也严格忽略
    nextResponseFactory = () =>
      new Response(
        JSON.stringify({
          tag_name: "0.2.0-beta.1",
          html_url:
            "https://github.com/OpenBayLab/CrabUI/releases/tag/0.2.0-beta.1",
          draft: false,
          prerelease: true,
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    const checkerPrerelease = createReleaseUpdateChecker({
      objectRuntime,
      currentVersion: "0.1.0",
      apiUrl: "https://api.github.com/repos/OpenBayLab/CrabUI/releases/latest",
      now: () => fakeNow + 3 * 60 * 60 * 1000,
      fetchImpl: fakeFetch,
    });
    expect(await checkerPrerelease.checkNow()).toBeNull();
    checkerPrerelease.close();
  });
});
