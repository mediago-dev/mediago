import { mkdirSync } from "node:fs";
import dayjs from "dayjs";
import logger, { type Logger } from "electron-log";
import path from "node:path";
import { appName, workspace } from "../utils";

export default class ElectronLogger {
  logger: Logger;

  constructor() {
    const logsDir = path.resolve(workspace, "logs");
    mkdirSync(logsDir, { recursive: true });

    logger.transports.file.level = "info";
    logger.transports.file.resolvePathFn = () => {
      const datetime = dayjs().format("YYYY-MM-DD");
      return path.join(logsDir, `${datetime}-${appName}.log`);
    };
    logger.transports.file.format =
      "[{y}-{m}-{d} {h}:{i}:{s}.{ms}] [{level}] {text}";
    logger.transports.file.maxSize = 1024 * 1024 * 10; // 10MB per file

    logger.transports.console.level =
      process.env.NODE_ENV === "development" ? "debug" : "info";
    logger.transports.console.format = "{h}:{i}:{s} [{level}] {text}";

    this.logger = logger;
  }

  info(...args: unknown[]) {
    return this.logger.info(...this.normalizeArgs(args));
  }

  warn(...args: unknown[]) {
    return this.logger.warn(...this.normalizeArgs(args));
  }

  error(...args: unknown[]) {
    return this.logger.error(...this.normalizeArgs(args));
  }

  debug(...args: unknown[]) {
    return this.logger.debug(...this.normalizeArgs(args));
  }

  private normalizeArgs(args: unknown[]): unknown[] {
    return args.map((arg) => {
      if (arg instanceof Error) {
        return arg.stack ?? arg.message;
      }
      return arg;
    });
  }
}
