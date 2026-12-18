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
    sendFirstMessage: "",
    sendMessage: "",
    stopExecution: "",
  };
}

export function canBindSession(harness: {
  binary: string;
  cli_mappings: Pick<HarnessCliMappings, "sendMessage" | "createSession"> & { sendFirstMessage?: string };
}): boolean {
  const { createSession, sendFirstMessage, sendMessage } = harness.cli_mappings;
  const first = sendFirstMessage?.trim();
  return Boolean(
    harness.binary.trim() &&
    sendMessage.includes("{prompt}") &&
    sendMessage.includes("{session}") &&
    (first
      ? !createSession.trim() && first.includes("{prompt}") && !first.includes("{session}")
      : createSession.trim() && !createSession.includes("{prompt}"))
  );
}
