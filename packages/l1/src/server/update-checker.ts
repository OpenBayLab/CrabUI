import type { SystemUpdateInfo } from "@crabui/shell-bridge";
import l1Pkg from "../../package.json";
import type { ObjectRuntime } from "../object-runtime/index";

const DEFAULT_GITHUB_LATEST_RELEASE_API =
  "https://api.github.com/repos/OpenBayLab/CrabUI/releases/latest";
const DEFAULT_GITHUB_RELEASE_TAG_BASE =
  "https://github.com/OpenBayLab/CrabUI/releases/tag/";
const DEFAULT_CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000;
const MIN_RATE_LIMIT_BACKOFF_MS = 60 * 60 * 1000;
const REQUEST_TIMEOUT_MS = 10_000;

interface ParsedSemver {
  normalized: string;
  major: number;
  minor: number;
  patch: number;
  prerelease: Array<number | string>;
}

const SEMVER_RE =
  /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+([0-9A-Za-z.-]+))?$/;

function parseSemver(raw: string): ParsedSemver | null {
  const cleaned = raw.trim().replace(/^[vV]/, "");
  const m = SEMVER_RE.exec(cleaned);
  if (!m) return null;

  const major = Number(m[1]);
  const minor = Number(m[2]);
  const patch = Number(m[3]);
  if (
    !Number.isSafeInteger(major) ||
    !Number.isSafeInteger(minor) ||
    !Number.isSafeInteger(patch)
  ) {
    return null;
  }

  const prerelease: Array<number | string> = [];
  if (m[4]) {
    const parts = m[4].split(".");
    for (const part of parts) {
      if (!part) return null;
      if (/^\d+$/.test(part)) {
        if (part.length > 1 && part.startsWith("0")) {
          prerelease.push(part);
        } else {
          prerelease.push(Number(part));
        }
      } else {
        prerelease.push(part);
      }
    }
  }

  const normalized = m[4]
    ? `${major}.${minor}.${patch}-${m[4]}`
    : `${major}.${minor}.${patch}`;

  return {
    normalized,
    major,
    minor,
    patch,
    prerelease,
  };
}

export function normalizeSemverString(raw: string): string | null {
  return parseSemver(raw)?.normalized ?? null;
}

export function compareSemver(aRaw: string, bRaw: string): number {
  const a = parseSemver(aRaw);
  const b = parseSemver(bRaw);
  if (!a || !b) return 0;

  if (a.major !== b.major) return a.major > b.major ? 1 : -1;
  if (a.minor !== b.minor) return a.minor > b.minor ? 1 : -1;
  if (a.patch !== b.patch) return a.patch > b.patch ? 1 : -1;

  if (a.prerelease.length === 0 && b.prerelease.length === 0) return 0;
  if (a.prerelease.length === 0) return 1;
  if (b.prerelease.length === 0) return -1;

  const len = Math.max(a.prerelease.length, b.prerelease.length);
  for (let i = 0; i < len; i++) {
    const idA = a.prerelease[i];
    const idB = b.prerelease[i];
    if (idA === undefined) return -1;
    if (idB === undefined) return 1;
    if (idA === idB) continue;

    const numA = typeof idA === "number";
    const numB = typeof idB === "number";
    if (numA && numB) return idA > idB ? 1 : -1;
    if (numA !== numB) return numA ? -1 : 1;
    return String(idA) > String(idB) ? 1 : -1;
  }

  return 0;
}

function isSameUpdateInfo(
  a: SystemUpdateInfo | null,
  b: SystemUpdateInfo | null
): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    a.current_version === b.current_version &&
    a.latest_version === b.latest_version &&
    a.release_url === b.release_url
  );
}

function isSafeHttpUrl(raw: unknown): raw is string {
  if (typeof raw !== "string" || !raw.trim()) return false;
  try {
    const u = new URL(raw.trim());
    return u.protocol === "https:" || u.protocol === "http:";
  } catch {
    return false;
  }
}

export interface ReleaseUpdateCheckerOptions {
  objectRuntime: ObjectRuntime;
  currentVersion?: string;
  apiUrl?: string;
  checkIntervalMs?: number;
  now?: () => number;
  fetchImpl?: typeof fetch;
  onUpdateInfoChanged?: (info: SystemUpdateInfo | null) => void;
}

export interface ReleaseUpdateChecker {
  readonly currentVersion: string;
  init(): Promise<void>;
  getUpdateInfo(): SystemUpdateInfo | null;
  checkManual(): Promise<"offline" | "limited" | "current" | "available">;
  checkNow(): Promise<SystemUpdateInfo | null>;
  reloadFromCache(): Promise<SystemUpdateInfo | null>;
  close(): void;
}

export function createReleaseUpdateChecker(
  options: ReleaseUpdateCheckerOptions
): ReleaseUpdateChecker {
  const { objectRuntime } = options;
  const nowFn = options.now ?? (() => Date.now());
  const fetchFn = options.fetchImpl ?? fetch;

  const rawCurrentVersion =
    options.currentVersion?.trim() ||
    process.env.CRABUI_CURRENT_VERSION_OVERRIDE?.trim() ||
    l1Pkg.version ||
    "0.2.0";
  const currentVersion =
    normalizeSemverString(rawCurrentVersion) ?? rawCurrentVersion;

  const explicitApiUrl =
    options.apiUrl?.trim() || process.env.CRABUI_UPDATE_CHECK_URL?.trim() || "";
  const apiUrl = explicitApiUrl || DEFAULT_GITHUB_LATEST_RELEASE_API;

  const envInterval = Number(process.env.CRABUI_UPDATE_CHECK_INTERVAL_MS);
  const checkIntervalMs =
    options.checkIntervalMs ??
    (Number.isFinite(envInterval) && envInterval >= 100
      ? envInterval
      : DEFAULT_CHECK_INTERVAL_MS);

  const isAutomatedTestWithoutMock =
    !explicitApiUrl &&
    (Boolean(process.env.VITEST) ||
      Boolean(process.env.CRABUI_EXTERNAL_URL_LOG) ||
      process.env.CRABUI_DISABLE_UPDATE_CHECK === "1");

  let outcome: "offline" | "limited" | "ok" = "offline";
  let currentUpdateInfo: SystemUpdateInfo | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let inFlightCheck: Promise<SystemUpdateInfo | null> | null = null;
  let closed = false;

  function computeUpdateInfoFromValues(
    latestVersion: string | null | undefined,
    releaseUrl: string | null | undefined
  ): SystemUpdateInfo | null {
    if (!latestVersion || !releaseUrl) return null;
    const normalizedLatest = normalizeSemverString(latestVersion);
    if (!normalizedLatest) return null;
    if (compareSemver(normalizedLatest, currentVersion) <= 0) {
      return null;
    }
    return {
      current_version: currentVersion,
      latest_version: normalizedLatest,
      release_url: releaseUrl,
    };
  }

  function applyNextUpdateInfo(next: SystemUpdateInfo | null): void {
    if (isSameUpdateInfo(currentUpdateInfo, next)) return;
    currentUpdateInfo = next;
    if (!closed) {
      options.onUpdateInfoChanged?.(next);
    }
  }

  function clearScheduledTimer(): void {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  }

  function scheduleNextCheck(delayMs: number): void {
    clearScheduledTimer();
    if (closed || isAutomatedTestWithoutMock) return;
    const clampedDelay = Math.max(250, Math.min(delayMs, DEFAULT_CHECK_INTERVAL_MS * 4));
    timer = setTimeout(() => {
      timer = null;
      if (closed) return;
      void runCheckAndReschedule();
    }, clampedDelay);
    timer.unref?.();
  }

  async function performHttpCheck(): Promise<SystemUpdateInfo | null> {
    if (closed || isAutomatedTestWithoutMock) {
      return currentUpdateInfo;
    }

    outcome = "offline";
    const cache = await objectRuntime.readUpdateCheckCache();

    const headers: Record<string, string> = {
      Accept: "application/vnd.github+json",
      "User-Agent": `CrabUI/${currentVersion}`,
      "X-GitHub-Api-Version": "2022-11-28",
    };
    // GitHub REST API 对携带 If-None-Match 命中 304 Not Modified 的请求不扣减 60 次/小时匿名限额
    if (cache.etag) {
      headers["If-None-Match"] = cache.etag;
    }

    let res: Response;
    try {
      res = await fetchFn(apiUrl, {
        method: "GET",
        headers,
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch {
      return currentUpdateInfo;
    }

    if (closed) return currentUpdateInfo;
    const completedAt = nowFn();

    if (res.status === 304) {
      outcome = "ok";
      await objectRuntime.writeUpdateCheckCache({
        ...cache,
        last_checked_at_ms: completedAt,
        backoff_until_ms: undefined,
      });
      const next = computeUpdateInfoFromValues(
        cache.latest_version,
        cache.release_url
      );
      applyNextUpdateInfo(next);
      return currentUpdateInfo;
    }

    if (res.status === 404) {
      outcome = "ok";
      await objectRuntime.writeUpdateCheckCache({
        last_checked_at_ms: completedAt,
        latest_version: null,
        release_url: null,
      });
      applyNextUpdateInfo(null);
      return currentUpdateInfo;
    }

    if (res.status === 403 || res.status === 429) {
      const retryAfterSec = Number(res.headers.get("retry-after"));
      const resetEpochSec = Number(res.headers.get("x-ratelimit-reset"));
      outcome = "limited";
      let backoffUntil = completedAt + MIN_RATE_LIMIT_BACKOFF_MS;
      if (Number.isFinite(retryAfterSec) && retryAfterSec > 0) {
        backoffUntil = Math.max(
          backoffUntil,
          completedAt + Math.ceil(retryAfterSec * 1000)
        );
      }
      if (Number.isFinite(resetEpochSec) && resetEpochSec > 0) {
        backoffUntil = Math.max(backoffUntil, Math.ceil(resetEpochSec * 1000));
      }
      await objectRuntime.writeUpdateCheckCache({
        ...cache,
        backoff_until_ms: backoffUntil,
      });
      return currentUpdateInfo;
    }

    if (!res.ok) {
      return currentUpdateInfo;
    }

    let payload: unknown;
    try {
      payload = await res.json();
    } catch {
      return currentUpdateInfo;
    }

    if (!payload || typeof payload !== "object") {
      return currentUpdateInfo;
    }

    const record = payload as {
      tag_name?: unknown;
      html_url?: unknown;
      draft?: unknown;
      prerelease?: unknown;
    };

    const nextEtag = res.headers.get("etag")?.trim() || undefined;

    if (record.draft === true || record.prerelease === true) {
      await objectRuntime.writeUpdateCheckCache({
        ...(nextEtag ? { etag: nextEtag } : {}),
        last_checked_at_ms: completedAt,
        latest_version: null,
        release_url: null,
      });
      applyNextUpdateInfo(null);
      return currentUpdateInfo;
    }

    const rawTag = typeof record.tag_name === "string" ? record.tag_name.trim() : "";
    const parsedVersion = normalizeSemverString(rawTag);
    if (!parsedVersion || parsedVersion.includes("-")) {
      await objectRuntime.writeUpdateCheckCache({
        ...(nextEtag ? { etag: nextEtag } : {}),
        last_checked_at_ms: completedAt,
        latest_version: null,
        release_url: null,
      });
      applyNextUpdateInfo(null);
      return currentUpdateInfo;
    }

    const releaseUrl = isSafeHttpUrl(record.html_url)
      ? record.html_url.trim()
      : `${DEFAULT_GITHUB_RELEASE_TAG_BASE}${encodeURIComponent(rawTag)}`;

    await objectRuntime.writeUpdateCheckCache({
      ...(nextEtag ? { etag: nextEtag } : {}),
      last_checked_at_ms: completedAt,
      latest_version: parsedVersion,
      release_url: releaseUrl,
    });

    outcome = "ok";
    const nextInfo = computeUpdateInfoFromValues(parsedVersion, releaseUrl);
    applyNextUpdateInfo(nextInfo);
    return currentUpdateInfo;
  }

  async function checkNow(): Promise<SystemUpdateInfo | null> {
    if (closed) return currentUpdateInfo;
    if (inFlightCheck) return inFlightCheck;
    inFlightCheck = performHttpCheck().finally(() => {
      inFlightCheck = null;
    });
    return inFlightCheck;
  }

  async function computeNextDelayFromCache(): Promise<number> {
    const cache = await objectRuntime.readUpdateCheckCache();
    const now = nowFn();
    if (cache.backoff_until_ms && cache.backoff_until_ms > now) {
      return cache.backoff_until_ms - now;
    }
    if (cache.last_checked_at_ms && cache.last_checked_at_ms <= now) {
      const elapsed = now - cache.last_checked_at_ms;
      if (elapsed < checkIntervalMs) {
        return checkIntervalMs - elapsed;
      }
    }
    return checkIntervalMs;
  }

  async function runCheckAndReschedule(): Promise<void> {
    await checkNow();
    if (closed || isAutomatedTestWithoutMock) return;
    const delay = await computeNextDelayFromCache();
    scheduleNextCheck(delay);
  }

  async function reloadFromCache(): Promise<SystemUpdateInfo | null> {
    const cache = await objectRuntime.readUpdateCheckCache();
    const next = computeUpdateInfoFromValues(
      cache.latest_version,
      cache.release_url
    );
    applyNextUpdateInfo(next);
    return currentUpdateInfo;
  }

  return {
    currentVersion,
    async init(): Promise<void> {
      const cache = await objectRuntime.readUpdateCheckCache();
      currentUpdateInfo = computeUpdateInfoFromValues(
        cache.latest_version,
        cache.release_url
      );

      if (closed || isAutomatedTestWithoutMock) {
        return;
      }

      const now = nowFn();
      if (cache.backoff_until_ms && cache.backoff_until_ms > now) {
        scheduleNextCheck(cache.backoff_until_ms - now);
        return;
      }
      if (
        cache.last_checked_at_ms &&
        cache.last_checked_at_ms <= now &&
        now - cache.last_checked_at_ms < checkIntervalMs
      ) {
        scheduleNextCheck(checkIntervalMs - (now - cache.last_checked_at_ms));
        return;
      }

      void runCheckAndReschedule();
    },

    getUpdateInfo(): SystemUpdateInfo | null {
      return currentUpdateInfo;
    },

    async checkManual() {
      const cache = await objectRuntime.readUpdateCheckCache();
      if (cache.backoff_until_ms && cache.backoff_until_ms > nowFn()) return "limited";
      const result = await checkNow();
      if (outcome !== "ok") return outcome;
      return result ? "available" : "current";
    },
    checkNow,
    reloadFromCache,

    close(): void {
      closed = true;
      clearScheduledTimer();
    },
  };
}
