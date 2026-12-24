import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./index.css";
import { JoinedLine } from "./items/JoinedLine";
import { NetworkNote } from "./studio/NetworkNote";
import { StudioApp } from "./studio/StudioApp";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <NetworkNote />
    <StudioApp />
    <JoinedLine />
  </StrictMode>,
);
