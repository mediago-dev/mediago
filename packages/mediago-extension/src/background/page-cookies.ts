import { DownloadType } from "@mediago/common";

import type { DetectedSource } from "../shared/types";

export type PageCookieReader = (details: {
  url: string;
}) => Promise<Pick<chrome.cookies.Cookie, "name" | "value">[]>;

function withCookieHeader(headers: string | undefined, cookie: string): string {
  const retained = (headers ?? "")
    .replace(/\r\n/g, "\n")
    .split("\n")
    .filter((header) => !/^\s*cookie\s*:/i.test(header));
  retained.push(`Cookie: ${cookie}`);
  return retained.filter(Boolean).join("\n");
}

function isMatchingDomain(hostname: string, domain: string): boolean {
  return hostname === domain || hostname.endsWith(`.${domain}`);
}

function sessionCookieURL(source: DetectedSource): string | undefined {
  const url = new URL(source.url);
  if (url.protocol !== "https:") return undefined;
  const hostname = url.hostname.toLowerCase();
  if (
    source.type === DownloadType.xiaohongshu &&
    (isMatchingDomain(hostname, "xiaohongshu.com") ||
      isMatchingDomain(hostname, "xhslink.com"))
  ) {
    return "https://www.xiaohongshu.com/";
  }
  if (
    source.type === DownloadType.youtube &&
    ["douyin.com", "www.douyin.com", "v.douyin.com"].includes(hostname)
  ) {
    return "https://www.douyin.com/";
  }
  return undefined;
}

/** Attach the matching browser session only for an explicit HTTP download. */
export async function enrichSourcesWithPageCookies(
  sources: DetectedSource[],
  readCookies: PageCookieReader = (details) => chrome.cookies.getAll(details),
): Promise<DetectedSource[]> {
  return Promise.all(
    sources.map(async (source) => {
      try {
        const url = sessionCookieURL(source);
        if (!url) return source;
        const cookies = await readCookies({ url });
        const cookie = cookies
          .filter(({ name }) => name.trim() !== "")
          .map(({ name, value }) => `${name}=${value}`)
          .join("; ");
        if (!cookie) return source;
        return {
          ...source,
          headers: withCookieHeader(source.headers, cookie),
        };
      } catch {
        return source;
      }
    }),
  );
}
