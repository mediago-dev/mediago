import { type ClassValue, clsx } from "clsx";
import dayjs from "dayjs";
import relativeTime from "dayjs/plugin/relativeTime";
import "dayjs/locale/it";
import "dayjs/locale/zh-cn";
import { twMerge } from "tailwind-merge";
import { isUrl } from "./url";

export { isWeb } from "../environment";

dayjs.extend(relativeTime);

export { http, setupHttp } from "./http";
export { tdApp } from "./tdapp";

export const generateUrl = (url: string) => {
  let result = url;
  if (!/^https?:\/\//.test(url)) {
    result = `https://${url}`;
  }
  if (!isUrl(result)) {
    result = `https://www.baidu.com/s?word=${url}`;
  }
  return result;
};

export function moment() {
  return dayjs().format("YYYY-MM-DDTHH:mm:ssZ");
}

export function fromatDateTime(
  d: string | number | Date | undefined,
  tmpStr: string = "YYYY/MM/DD HH:mm:ss",
) {
  if (!d) return "";

  return dayjs(d).format(tmpStr);
}

export function formatRelativeTime(
  d: string | number | Date | undefined,
  language: string,
) {
  if (!d) return "";

  const value = dayjs(d);
  if (!value.isValid()) return "";

  const locale = language.startsWith("zh")
    ? "zh-cn"
    : language.startsWith("it")
      ? "it"
      : "en";
  return value.locale(locale).fromNow();
}

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}
