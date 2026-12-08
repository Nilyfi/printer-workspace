import React from "react";
import { createRoot } from "react-dom/client";
import "@fontsource-variable/inter";
import "./styles/tokens.css";
import "./styles/layout.css";
import { App } from "./App";
import "./styles/workspace-shell.css";
import "./styles/motion.css";
import "./styles/theme-transition.css";

// Chromium can match :focus-visible on a native select after a mouse click.
document.addEventListener(
  "pointerdown",
  () => {
    document.documentElement.dataset.pointerFocus = "";
  },
  true,
);
document.addEventListener(
  "keydown",
  () => {
    delete document.documentElement.dataset.pointerFocus;
  },
  true,
);

createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
