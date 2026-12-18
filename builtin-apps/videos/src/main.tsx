import React from "react";
import ReactDOM from "react-dom/client";
import "@crabui/ui/tokens.css";
import { VideoPlayerApp } from "./VideoPlayerApp";

const rootEl = document.getElementById("root");
if (rootEl) {
  ReactDOM.createRoot(rootEl).render(
    <React.StrictMode>
      <VideoPlayerApp />
    </React.StrictMode>
  );
}
