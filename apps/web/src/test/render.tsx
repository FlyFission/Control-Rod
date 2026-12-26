import type { ReactNode } from "react";
import { render } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from "@tanstack/react-router";

/** Renders a component inside a fresh query client and a one-page router. */
export async function renderPage(node: ReactNode) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const root = createRootRoute();
  const page = createRoute({ getParentRoute: () => root, path: "/", component: () => <>{node}</> });
  const pkg = createRoute({ getParentRoute: () => root, path: "/packages/$id", component: () => <p>package</p> });
  const inbox = createRoute({ getParentRoute: () => root, path: "/inbox", component: () => <p>inbox</p> });
  const agents = createRoute({ getParentRoute: () => root, path: "/agents", component: () => <p>agents</p> });
  const plant = createRoute({ getParentRoute: () => root, path: "/plant", component: () => <p>plant</p> });
  const router = createRouter({
    routeTree: root.addChildren([page, pkg, inbox, agents, plant]),
    history: createMemoryHistory({ initialEntries: ["/"] }),
  });
  await router.load();
  const utils = render(
    <QueryClientProvider client={qc}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return { ...utils, qc, router };
}
