import { StrictMode, Suspense, lazy } from "react";
import { createRoot } from "react-dom/client";
import { usePath } from "./design/router";
import "./index.css";

// Each surface is its own chunk: the landing page never loads the dashboard bundle.
const Landing = lazy(() => import("./landing/Landing"));
const App = lazy(() => import("./App"));
const TwinPage = lazy(() => import("./immersive/TwinPage"));

function Root() {
  const path = usePath();
  const screen = path.startsWith("/app") ? <App /> : path.startsWith("/twin") ? <TwinPage /> : <Landing />;
  return <Suspense fallback={<div className="h-full bg-bg" />}>{screen}</Suspense>;
}

const root = document.getElementById("root");
if (!root) throw new Error("#root missing");
createRoot(root).render(
  <StrictMode>
    <Root />
  </StrictMode>,
);
