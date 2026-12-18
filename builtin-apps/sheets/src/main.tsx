import React from "react";
import ReactDOM from "react-dom/client";
import "@crabui/ui/tokens.css";
import { SheetViewerApp } from "./SheetViewerApp";

const rootEl = document.getElementById("root");
if (rootEl) {
  ReactDOM.createRoot(rootEl).render(
    <React.StrictMode>
      <SheetViewerApp />
    </React.StrictMode>
  );
}
