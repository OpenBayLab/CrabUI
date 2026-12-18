import React from "react";
import ReactDOM from "react-dom/client";
import "@crabui/ui/tokens.css";
import { SlideViewerApp } from "./SlideViewerApp";

const rootEl = document.getElementById("root");
if (rootEl) {
  ReactDOM.createRoot(rootEl).render(
    <React.StrictMode>
      <SlideViewerApp />
    </React.StrictMode>
  );
}
