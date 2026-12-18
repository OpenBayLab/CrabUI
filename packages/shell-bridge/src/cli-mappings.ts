import type { HarnessCliMappings } from "./protocol";

export function cliExecutableToken(binary: string): string {
  const value = binary.trim() || "my-harness";
  if (!/[\s'"\\]/.test(value)) return value;
  return "'" + value.replaceAll("'", "'\\''") + "'";
}

export function emptyCliMappings(): HarnessCliMappings {
  return {
    listModels: "",
    selectModel: "",
    setReasoningEffort: "",
    listSessions: "",
    createSession: "",
    resumeSession: "",
    renameSession: "",
    deleteSession: "",
    sendMessage: "",
    stopExecution: "",
  };
}
