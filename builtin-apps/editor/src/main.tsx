import React from "react";
import ReactDOM from "react-dom/client";
import "@crabui/ui/tokens.css";
import { EditorApp } from "./EditorApp";

const rootEl = document.getElementById("root");
if (rootEl) {
  ReactDOM.createRoot(rootEl).render(
    <React.StrictMode>
      <EditorApp />
    </React.StrictMode>
  );
}
