import axios, { type InternalAxiosRequestConfig } from "axios";
import { isWeb } from "@/environment";
import i18n from "@/i18n";
import { useAppStore } from "@/store/app";

const http = axios.create({});

function shouldSkipAuthRedirect(config?: InternalAxiosRequestConfig) {
  return config?.suppressAuthRedirect === true;
}

function redirectToSigninIfNeeded(config?: InternalAxiosRequestConfig) {
  if (!isWeb || shouldSkipAuthRedirect(config)) return;
  useAppStore.getState().setAppStore({ apiKey: "" });
  if (!window.location.pathname.startsWith("/signin")) {
    window.location.pathname = "/signin";
  }
}

function applyLanguageHeader(config: InternalAxiosRequestConfig) {
  const language = document.documentElement.lang || navigator.language;
  if (language) {
    config.headers.set("Accept-Language", language);
  }
}

/**
 * Initialize http instance with Go Core base URL.
 * Called once during adapter bootstrap after discovering the core URL.
 */
export function setupHttp(baseURL: string) {
  http.defaults.baseURL = baseURL;
}

http.interceptors.request.use((config) => {
  applyLanguageHeader(config);
  const { apiKey } = useAppStore.getState();
  if (apiKey) {
    config.headers.set("X-API-Key", apiKey);
  }
  return config;
});

http.interceptors.response.use(
  (response) => {
    const res = response.data;
    if (res && typeof res === "object" && "success" in res) {
      if (res.success) {
        return res.data;
      }
      if (res.code === 401) {
        redirectToSigninIfNeeded(response.config);
      }
      return Promise.reject(new Error(res.message || i18n.t("unknownError")));
    }
    return res;
  },
  (error) => {
    const resp = error.response;
    if (resp && resp.status === 401) {
      redirectToSigninIfNeeded(error.config);
    }
    const serverMessage = resp?.data?.message;
    if (typeof serverMessage === "string" && serverMessage.length > 0) {
      return Promise.reject(new Error(serverMessage));
    }
    return Promise.reject(error);
  },
);

export { http };
