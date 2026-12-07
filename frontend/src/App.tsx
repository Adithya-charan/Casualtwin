import { AnimatePresence, motion } from "framer-motion";
import { BarChart3, Box, FlaskConical, GitBranch, GitCompare, GitFork, Gauge, Boxes, Gavel, History, LayoutDashboard, Library, MessageSquare, Network, Radar, ShieldCheck, SlidersHorizontal, Stethoscope } from "lucide-react";
import { Suspense, lazy, useCallback, useEffect, useState, type ReactNode } from "react";
import { AlarmBanner } from "./components/AlarmBanner";
import { Toasts } from "./components/Alerts";
import { TopBar } from "./components/TopBar";
import { Button, EmptyState, ErrorState, Skeleton } from "./components/ui";
import { useBackendBootstrap } from "./lib/bootstrap";
import { navigate, onLinkClick, usePath } from "./design/router";
import { Overview } from "./pages/Overview";
import { useGraphStore, useSimStore } from "./state/stores";

const CausalGraphPage = lazy(() => import("./pages/CausalGraphPage"));
const WhatIfPage = lazy(() => import("./pages/WhatIfPage"));
const ComparePage = lazy(() => import("./pages/ComparePage"));
const PostMortemPage = lazy(() => import("./pages/PostMortemPage"));
const MetricsPage = lazy(() => import("./pages/MetricsPage"));
const EvidencePage = lazy(() => import("./pages/EvidencePage"));
const TimeMachinePage = lazy(() => import("./pages/TimeMachinePage"));
const CounterfactualPage = lazy(() => import("./pages/CounterfactualPage"));
const LabPage = lazy(() => import("./pages/LabPage"));
const SafetyPage = lazy(() => import("./pages/SafetyPage"));
const IntegrityPage = lazy(() => import("./pages/IntegrityPage"));
const MemoryPage = lazy(() => import("./pages/MemoryPage"));
const CourtPage = lazy(() => import("./pages/CourtPage"));
const FleetPage = lazy(() => import("./pages/FleetPage"));
const AssistantPage = lazy(() => import("./pages/AssistantPage"));

export type Route = "overview" | "graph" | "whatif" | "compare" | "postmortem" | "evidence" | "counterfactual" | "timemachine" | "lab" | "safety" | "integrity" | "memory" | "court" | "fleet" | "assistant" | "metrics";

type NavItem = { id: Route; label: string; icon: ReactNode; title: string };
const ic = "h-5 w-5";

/** Sidebar groups. Routes are unchanged; only the grouping and order are new. */
const NAV_GROUPS: { group: string; items: NavItem[] }[] = [
  {
    group: "MAIN",
    items: [
      { id: "overview", label: "Overview", title: "Digital twin overview", icon: <LayoutDashboard className={ic} aria-hidden /> },
      { id: "assistant", label: "Assistant", title: "Grounded assistant", icon: <MessageSquare className={ic} aria-hidden /> },
    ],
  },
  {
    group: "CAUSAL INTELLIGENCE",
    items: [
      { id: "graph", label: "Graph", title: "Causal graph", icon: <Network className={ic} aria-hidden /> },
      { id: "whatif", label: "What-If", title: "What-if simulator", icon: <SlidersHorizontal className={ic} aria-hidden /> },
      { id: "compare", label: "Compare", title: "CausalTwin vs SHAP baseline", icon: <GitCompare className={ic} aria-hidden /> },
      { id: "counterfactual", label: "Counterfactual", title: "Counterfactual analysis", icon: <GitBranch className={ic} aria-hidden /> },
      { id: "postmortem", label: "Post-mortem", title: "Root-cause post-mortem", icon: <Stethoscope className={ic} aria-hidden /> },
      { id: "evidence", label: "Evidence", title: "Evidence and preventability", icon: <Radar className={ic} aria-hidden /> },
      { id: "lab", label: "Experiments", title: "Experiments", icon: <FlaskConical className={ic} aria-hidden /> },
    ],
  },
  {
    group: "RELIABILITY",
    items: [
      { id: "safety", label: "Safety", title: "Safety Guardian", icon: <ShieldCheck className={ic} aria-hidden /> },
      { id: "integrity", label: "Sensors", title: "Sensor integrity", icon: <Gauge className={ic} aria-hidden /> },
      { id: "memory", label: "Memory", title: "Causal fingerprints", icon: <Library className={ic} aria-hidden /> },
      { id: "court", label: "Court", title: "Hypothesis court", icon: <Gavel className={ic} aria-hidden /> },
      { id: "fleet", label: "Fleet", title: "Fleet causal diff (simulated machines)", icon: <Boxes className={ic} aria-hidden /> },
    ],
  },
  {
    group: "INSIGHTS",
    items: [
      { id: "timemachine", label: "Time Machine", title: "Time machine", icon: <History className={ic} aria-hidden /> },
      { id: "metrics", label: "Metrics", title: "Evaluation metrics", icon: <BarChart3 className={ic} aria-hidden /> },
    ],
  },
];
const NAV: NavItem[] = NAV_GROUPS.flatMap((g) => g.items);
const groupOf = (r: Route): string => NAV_GROUPS.find((g) => g.items.some((i) => i.id === r))?.group ?? "MAIN";

const routeFromPath = (path: string): Route => {
  const h = path.replace(/^\/app\/?/, "").split("/")[0] as Route;
  return NAV.some((n) => n.id === h) ? h : "overview";
};

export default function App() {
  const route = routeFromPath(usePath());
  const [focusVar, setFocusVar] = useState<string | null>(null);
  const { error, retry } = useBackendBootstrap();
  const status = useSimStore((s) => s.status);
  const connection = useSimStore((s) => s.connection);
  const ready = status?.ready ?? false;

  const go = useCallback((r: Route, variable?: string) => {
    if (variable) {
      setFocusVar(variable);
      if (r === "graph") useGraphStore.getState().selectNode(variable);
    }
    navigate(`/app/${r}`);
  }, []);

  const current: NavItem = NAV.find((n) => n.id === route) ?? (NAV[0] as NavItem);
  useEffect(() => {
    document.title = `${current.title} · CausalTwin`;
  }, [current]);

  let body: ReactNode;
  if (!ready) {
    body = error && connection !== "connected" ? (
      <ErrorState message={`${error}. ${import.meta.env.PROD ? "The server may still be starting; retry in a few seconds." : "Start the backend with: uvicorn causaltwin.api.main:app"}`} onRetry={retry} />
    ) : (
      <div className="mx-auto max-w-md p-10">
        <EmptyState title={`Backend is ${status?.status ?? "starting"}…`} hint="The twin trains its causal model on first launch (about 15 s, cached afterwards)." />
        <Skeleton className="mt-4 h-2" />
      </div>
    );
  } else {
    body = (
      <Suspense fallback={<div className="p-6"><Skeleton className="h-64" /></div>}>
        {route === "overview" && <Overview go={go} />}
        {route === "graph" && <CausalGraphPage focus={focusVar} />}
        {route === "whatif" && <WhatIfPage initialVar={focusVar} />}
        {route === "compare" && <ComparePage />}
        {route === "postmortem" && <PostMortemPage />}
        {route === "evidence" && <EvidencePage />}
        {route === "safety" && <SafetyPage />}
        {route === "integrity" && <IntegrityPage />}
        {route === "memory" && <MemoryPage />}
        {route === "court" && <CourtPage />}
        {route === "fleet" && <FleetPage />}
        {route === "assistant" && <AssistantPage />}
        {route === "counterfactual" && <CounterfactualPage />}
        {route === "lab" && <LabPage />}
        {route === "timemachine" && <TimeMachinePage />}
        {route === "metrics" && <MetricsPage />}
      </Suspense>
    );
  }

  return (
    <div className="flex h-full flex-col">
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-50 focus:rounded focus:bg-accent focus:px-3 focus:py-1">Skip to content</a>
      <TopBar />
      <AlarmBanner />
      <div className="flex min-h-0 flex-1">
        <nav aria-label="Main" className="flex w-14 shrink-0 flex-col gap-0.5 border-r border-border bg-surface p-2 xl:w-[200px]">
          {NAV_GROUPS.map((g, gi) => (
            <div key={g.group} className={gi ? "mt-2" : ""} role="group" aria-label={g.group}>
              <div className="hidden px-2.5 pb-1 pt-1 text-2xs uppercase tracking-[0.08em] text-muted xl:block">{g.group}</div>
              {gi > 0 && <div className="mx-2 mb-1 border-t border-border xl:hidden" aria-hidden />}
              {g.items.map((n) => (
                <a
                  key={n.id}
                  href={`/app/${n.id}`}
                  onClick={onLinkClick}
                  aria-current={route === n.id ? "page" : undefined}
                  title={n.title}
                  className={`flex h-9 items-center gap-3 rounded-panel border-l-2 px-2.5 text-sm transition-colors duration-150 ${route === n.id ? "border-accent bg-surface2 text-text" : "border-transparent text-muted hover:bg-surface2/60 hover:text-text"}`}
                >
                  <span className={route === n.id ? "text-accent" : ""}>{n.icon}</span>
                  <span className="hidden xl:inline">{n.label}</span>
                </a>
              ))}
            </div>
          ))}
          <a href="/twin" onClick={onLinkClick} title="Immersive twin" className="mt-2 flex h-10 items-center gap-3 rounded-panel border border-border px-2.5 text-sm text-muted transition-colors duration-150 hover:text-text">
            <Box className="h-5 w-5" aria-hidden />
            <span className="hidden xl:inline">Immersive twin</span>
          </a>
          <a href="/" onClick={onLinkClick} className="hidden px-2.5 pt-2 text-2xs uppercase text-muted hover:text-text xl:block">← Overview of the product</a>
          <div className="mt-auto hidden items-center gap-2 px-2 pb-1 text-[11px] text-muted xl:flex">
            <GitFork className="h-3.5 w-3.5" aria-hidden /> Local · no API keys
          </div>
        </nav>
        <div className="flex min-w-0 flex-1 flex-col">
        <nav aria-label="Breadcrumb" className="flex h-7 shrink-0 items-center gap-1.5 border-b border-border bg-surface px-3 text-2xs uppercase tracking-[0.08em] text-muted">
          <span>CausalTwin</span>
          <span aria-hidden>/</span>
          <span>{groupOf(route)}</span>
          <span aria-hidden>/</span>
          <span className="text-text" aria-current="page">{current.title}</span>
        </nav>
        <main id="main" className="relative min-h-0 min-w-0 flex-1 overflow-y-auto bg-bg">
          <AnimatePresence mode="wait">
            <motion.div
              key={route}
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.2, ease: [0.2, 0, 0, 1] }}
              className="h-full"
            >
              {body}
            </motion.div>
          </AnimatePresence>
        </main>
        </div>
      </div>
      <Toasts />
      {connection === "disconnected" && (
        <div className="fixed inset-x-0 bottom-0 z-40 bg-danger px-4 py-2 text-center text-sm text-white" role="alert">
          Lost connection to the backend. <Button variant="ghost" className="h-7 text-white underline" onClick={retry}>Retry</Button>
        </div>
      )}
    </div>
  );
}
