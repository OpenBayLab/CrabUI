export const TOPBAR_HEIGHT = 34;
export const TASKBAR_HEIGHT = 48;

let activeUiScaleFactor = 1;

export function getUiScaleFactor(): number {
  return activeUiScaleFactor;
}

export function setActiveUiScaleFactor(factor: number): void {
  activeUiScaleFactor = factor;
}

export function getStagePortalRoot(): HTMLElement {
  return document.getElementById("crabui-stage") ?? document.body;
}

export function getStageViewport(): { vw: number; vh: number } {
  if (typeof window === "undefined") return { vw: 1600, vh: 1000 };
  return {
    vw: Math.round(window.innerWidth / activeUiScaleFactor),
    vh: Math.round(window.innerHeight / activeUiScaleFactor),
  };
}

export function clientToStagePoint(
  clientX: number,
  clientY: number
): { x: number; y: number } {
  return {
    x: Math.round(clientX / activeUiScaleFactor),
    y: Math.round(clientY / activeUiScaleFactor),
  };
}
