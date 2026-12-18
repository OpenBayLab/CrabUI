import React from "react";
import ReactDOM from "react-dom/client";
import "@crabui/ui/tokens.css";
import { PdfViewerApp } from "./PdfViewerApp";

const rootEl = document.getElementById("root");
if (rootEl) {
  ReactDOM.createRoot(rootEl).render(
    <React.StrictMode>
      <PdfViewerApp />
    </React.StrictMode>
  );
}
