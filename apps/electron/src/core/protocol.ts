import path from "node:path";
import { URL } from "node:url";
import { protocol } from "electron";
import isDev from "electron-is-dev";
import { readFile, stat } from "node:fs/promises";
import mime from "mime-types";
import { defaultScheme } from "../utils";

export default class ProtocolService {
  create(): void {
    if (isDev) return;

    const rendererRoot = path.resolve(__dirname, "../renderer");
    const indexPath = path.join(rendererRoot, "index.html");

    protocol.handle(defaultScheme, async (req) => {
      let filePath = indexPath;
      try {
        const rawPath = new URL(req.url).pathname;
        const decoded = decodeURIComponent(rawPath);
        if (!decoded.includes("\\") && !decoded.includes("\0")) {
          const candidate = path.resolve(
            rendererRoot,
            decoded.replace(/^\/+/, ""),
          );
          if (
            candidate === rendererRoot ||
            candidate.startsWith(rendererRoot + path.sep)
          ) {
            const info = await stat(candidate).catch(() => null);
            if (info?.isFile()) {
              filePath = candidate;
            }
          }
        }
      } catch {
        filePath = indexPath;
      }

      const mimeType = mime.lookup(filePath);
      const data = await readFile(filePath);
      return new Response(data, {
        headers: { "Content-Type": mimeType || "text/html" },
      });
    });
  }
}
