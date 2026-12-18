import React from "react";
import ReactDOM from "react-dom/client";
import "@crabui/ui/tokens.css";
import { Model3dApp } from "./Model3dApp";

const rootEl = document.getElementById("root");
if (rootEl) {
  ReactDOM.createRoot(rootEl).render(
    <React.StrictMode>
      <Model3dApp />
    </React.StrictMode>
  );
}
