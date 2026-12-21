// Reproduce the App Router request boundary for the installed NextAuth callbacks.
// In particular, an anonymous request must have an empty cookie store. Calling
// the callback outside a request is a server failure, not anonymous sign-in.
import "next/dist/server/node-environment-baseline";
import { NextRequest } from "next/server";
import { createWorkStore } from "next/dist/server/async-storage/work-store";
import { createRequestStoreForAPI } from "next/dist/server/async-storage/request-store";
import { workAsyncStorage } from "next/dist/server/app-render/work-async-storage.external";
import { workUnitAsyncStorage } from "next/dist/server/app-render/work-unit-async-storage.external";

export const authRenderOpts = {
  cacheLifeProfiles: { default: { stale: 0, revalidate: 60, expire: 3600 } },
  staticPageGenerationTimeout: 60, validationLevel: "warning" as const,
  supportsDynamicResponse: true, cacheComponents: false,
  experimental: { authInterrupts: false, useCacheTimeout: 30, durableUseCacheEntries: false },
  onClose: () => {}, waitUntil: undefined, onAfterTaskError: undefined,
};

export function authRequest<T>(run: () => T, cookies: string[] = []): T {
  const request = new NextRequest("http://127.0.0.1/api/auth/callback/google", {
    headers: { host: "127.0.0.1", cookie: cookies.join("; ") },
  });
  const work = createWorkStore({
    page: "/api/auth/[...nextauth]/route", buildId: "test", deploymentId: "test",
    previouslyRevalidatedTags: [],
    renderOpts: authRenderOpts,
  });
  // The last (optional HMR hash) argument is present in Next 16.4.
  const createStore: (...args: [...Parameters<typeof createRequestStoreForAPI>, ...undefined[]]) =>
    ReturnType<typeof createRequestStoreForAPI> = createRequestStoreForAPI;
  const store = createStore(request, request.nextUrl,
    { tags: [], expirationsByCacheKind: new Map() }, undefined, undefined, undefined);
  return workAsyncStorage.run(work, () => workUnitAsyncStorage.run(store, run));
}
