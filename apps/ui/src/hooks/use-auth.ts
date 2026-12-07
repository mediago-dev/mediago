import { createElement, Fragment, type ReactNode } from "react";
import { Navigate, useLocation } from "react-router-dom";
import { useAppStore } from "@/store/app";
import { isWeb } from "@/utils";

export function AuthGuard({ children }: { children?: ReactNode }) {
  const location = useLocation();
  const apiKey = useAppStore((state) => state.apiKey);

  if (isWeb && location.pathname !== "/signin" && !apiKey) {
    return createElement(Navigate, { to: "/signin", replace: true });
  }

  return createElement(Fragment, null, children);
}
