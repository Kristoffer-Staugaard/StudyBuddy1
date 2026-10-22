import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { createBrowserRouter, RouterProvider } from "react-router";

import "./index.css";
import { ErrorPage, NotFound, RootErrorPage } from "./components/ErrorPage";
import { Layout } from "./components/Layout";
import { Loading } from "./components/States";
import { CheatSheetPage } from "./pages/CheatSheetPage";
import { ClaudeWorkPage } from "./pages/ClaudeWorkPage";
import { CoursePage } from "./pages/CoursePage";
import { CurrentSemesterRedirect } from "./pages/CurrentSemesterRedirect";
import { Library } from "./pages/Library";
import { NotesPage } from "./pages/NotesPage";
import { PracticePage } from "./pages/PracticePage";
import { TestsPage } from "./pages/TestsPage";
import { TopicPage } from "./pages/TopicPage";
import { SemesterDashboard } from "./pages/SemesterDashboard";
import { SemestersPage } from "./pages/SemestersPage";

const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: 1, refetchOnWindowFocus: false } },
});

const router = createBrowserRouter([
  {
    element: <Layout />,
    errorElement: <RootErrorPage />, // the layout itself broke
    children: [
      {
        // A page that breaks, or a link to nowhere, shows the error page inside the layout.
        errorElement: <ErrorPage />,
        children: [
          { index: true, element: <CurrentSemesterRedirect /> },
          { path: "s/:slug", element: <SemesterDashboard /> },
          { path: "s/:slug/library", element: <Library /> },
          { path: "s/:slug/c/:code", element: <CoursePage /> },
          { path: "s/:slug/practice", element: <PracticePage /> },
          { path: "s/:slug/tests", element: <TestsPage /> },
          { path: "s/:slug/notes", element: <NotesPage /> },
          { path: "s/:slug/notes/cheat-sheet", element: <CheatSheetPage /> },
          { path: "s/:slug/notes/:topicId", element: <TopicPage /> },
          { path: "s/:slug/claude-work", element: <ClaudeWorkPage /> },
          { path: "s/:slug/semesters", element: <SemestersPage /> },
          // The viewer pulls in PDF.js (~1 MB), so load it only when a PDF is opened.
          {
            path: "s/:slug/w/:sheetId",
            HydrateFallback: Loading, // editor, math rendering and PDF viewer load on demand
            lazy: async () => ({
              Component: (await import("./pages/WorkspacePage")).WorkspacePage,
            }),
          },
          {
            path: "s/:slug/scratch",
            HydrateFallback: Loading, // the notes and code editors load on demand
            lazy: async () => ({
              Component: (await import("./pages/ScratchPage")).ScratchPage,
            }),
          },
          {
            path: "s/:slug/m/:id",
            HydrateFallback: Loading, // shown while the viewer's code loads when opened directly by URL
            lazy: async () => ({
              Component: (await import("./pages/MaterialViewer"))
                .MaterialViewer,
            }),
          },
          { path: "*", element: <NotFound /> },
        ],
      },
    ],
  },
]);

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  </StrictMode>,
);
