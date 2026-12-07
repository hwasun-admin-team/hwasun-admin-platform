import { useState } from "react";
import { useWorkspaceFullView } from "./use-workspace-full-view";

export function useWorkMapFullView() {
  const [expanded, setExpanded] = useState(false);
  return { ...useWorkspaceFullView(expanded), expanded, setExpanded };
}
