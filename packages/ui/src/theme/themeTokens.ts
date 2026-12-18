import { createContext, useContext } from "react";

export type ThemeMode = "light" | "dark";

export interface RimGradientStops {
  start: string;
  mid: string;
  end: string;
}

export interface SurfaceToken {
  fill: string;
  rimStops: RimGradientStops;
  rimWidth: number;
  shadowCss?: string;
}

export interface RadiusHierarchy {
  windowOuter: number;
  windowInner: number;
  largeCard: number;
  bubble: number;
  composer: number;
  sessionItem: number;
  barButton: number;
  toolbarButton: number;
  compactChip: number;
  taskbarTabRadius: number;
  popover: number;
  menuItem: number;
}

export interface ThemeTokens {
  id: ThemeMode;
  isDarkText: boolean;
  radii: RadiusHierarchy;

  desktopBg: string;
  barBg: string;
  barBorder: string;
  hoverBg: string;
  dangerSoftBg: string;
  dangerText: string;

  textPrimary: string;
  textSecondary: string;
  textMuted: string;
  divider: string;
  accentCoral: string;
  eyebrowAccent: string;
  iconBlue: string;
  iconEmerald: string;

  primaryActionText: string;
  userBubbleText: string;

  windowOuterFocused: SurfaceToken;
  windowOuterUnfocused: SurfaceToken;
  windowInnerSheet: SurfaceToken;
  popoverSurface: SurfaceToken;
  sidebarCardActive: SurfaceToken;
  tabRail: SurfaceToken;
  tabActive: SurfaceToken;
  taskbarTabFocused: SurfaceToken;
  taskbarTabOpen: SurfaceToken;
  taskbarTabIdle: SurfaceToken;
  inputWell: SurfaceToken;
  agentBubble: SurfaceToken;
  userBubble: SurfaceToken;
  primaryAction: SurfaceToken;
  dangerAction: SurfaceToken;
  pillControl: SurfaceToken;
}

export const solidRim = (color: string): RimGradientStops => ({
  start: color,
  mid: color,
  end: color,
});

const subtleBevel = (top: string, mid: string, bottom: string): RimGradientStops => ({
  start: top,
  mid,
  end: bottom,
});

const MACOS_2026_RADII: RadiusHierarchy = {
  windowOuter: 34,
  windowInner: 24,
  largeCard: 20,
  bubble: 18,
  composer: 18,
  sessionItem: 14,
  barButton: 13,
  toolbarButton: 10.5,
  compactChip: 8.5,
  taskbarTabRadius: 10.5,
  popover: 16,
  menuItem: 9,
};

const LIGHT_WINDOW_SHELL: Omit<SurfaceToken, "shadowCss"> = {
  fill: "#F4F6FA",
  rimStops: subtleBevel("#FFFFFF", "#D8DFEB", "#CFD7E5"),
  rimWidth: 1.1,
};

const DARK_WINDOW_SHELL: Omit<SurfaceToken, "shadowCss"> = {
  fill: "#191D25",
  rimStops: subtleBevel("#363E4E", "#2C3240", "#242935"),
  rimWidth: 1.1,
};

export const LIGHT_THEME: ThemeTokens = {
  id: "light",
  isDarkText: true,
  radii: MACOS_2026_RADII,

  desktopBg: "linear-gradient(160deg, #ECEFF4 0%, #E4E8F0 100%)",
  barBg: "#F5F7FB",
  barBorder: "#DAE0EC",
  hoverBg: "#EAEFF7",
  dangerSoftBg: "#FFF1EE",
  dangerText: "#D9381E",

  textPrimary: "#12151C",
  textSecondary: "#4B5262",
  textMuted: "#848C9E",
  divider: "#E8ECF3",
  accentCoral: "#FF4D2D",
  eyebrowAccent: "#E04022",
  iconBlue: "#3462EC",
  iconEmerald: "#0E986E",
  primaryActionText: "#FFFFFF",
  userBubbleText: "#12151C",

  windowOuterFocused: {
    ...LIGHT_WINDOW_SHELL,
    shadowCss:
      "drop-shadow(0 24px 52px rgba(15, 22, 36, 0.17)) drop-shadow(0 5px 14px rgba(15, 22, 36, 0.075))",
  },
  windowOuterUnfocused: {
    ...LIGHT_WINDOW_SHELL,
    shadowCss: "drop-shadow(0 4px 12px rgba(15, 22, 36, 0.04))",
  },
  windowInnerSheet: {
    fill: "#FFFFFF",
    rimStops: solidRim("#E1E6F0"),
    rimWidth: 1.05,
  },
  popoverSurface: {
    fill: "#FFFFFF",
    rimStops: solidRim("#D5DCE8"),
    rimWidth: 1.1,
    shadowCss: "drop-shadow(0 10px 26px rgba(15, 20, 32, 0.08))",
  },
  sidebarCardActive: {
    fill: "#FFFFFF",
    rimStops: solidRim("#DCE2EC"),
    rimWidth: 1.05,
    shadowCss: "drop-shadow(0 2px 4px rgba(15, 20, 32, 0.03))",
  },
  tabRail: {
    fill: "#E9EDF4",
    rimStops: solidRim("#DFE4EE"),
    rimWidth: 1,
  },
  tabActive: {
    fill: "#FFFFFF",
    rimStops: solidRim("#DCE1EC"),
    rimWidth: 1,
    shadowCss: "drop-shadow(0 1px 3px rgba(15, 20, 32, 0.05))",
  },
  taskbarTabFocused: {
    fill: "#FFFFFF",
    rimStops: solidRim("#CFD6E4"),
    rimWidth: 1.1,
    shadowCss: "drop-shadow(0 2px 5px rgba(15, 20, 32, 0.045))",
  },
  taskbarTabOpen: {
    fill: "#EAEFF7",
    rimStops: solidRim("#D9E0EE"),
    rimWidth: 1,
  },
  taskbarTabIdle: {
    fill: "rgba(234, 239, 247, 0.45)",
    rimStops: solidRim("#E2E7F2"),
    rimWidth: 1,
  },
  inputWell: {
    fill: "#F5F7FA",
    rimStops: solidRim("#E0E5EF"),
    rimWidth: 1.1,
  },
  agentBubble: {
    fill: "#F6F8FB",
    rimStops: solidRim("#E5EAF2"),
    rimWidth: 1.05,
  },
  userBubble: {
    fill: "#EDF1F7",
    rimStops: solidRim("#DCE3EF"),
    rimWidth: 1.05,
  },
  primaryAction: {
    fill: "#181B22",
    rimStops: solidRim("#111319"),
    rimWidth: 1,
  },
  dangerAction: {
    fill: "#FFF1EE",
    rimStops: solidRim("#F8C9BF"),
    rimWidth: 1,
  },
  pillControl: {
    fill: "#FFFFFF",
    rimStops: solidRim("#DCE2ED"),
    rimWidth: 1,
  },
};

export const DARK_THEME: ThemeTokens = {
  id: "dark",
  isDarkText: false,
  radii: MACOS_2026_RADII,

  desktopBg: "linear-gradient(160deg, #15181F 0%, #111318 100%)",
  barBg: "#15181F",
  barBorder: "#262B36",
  hoverBg: "#252B37",
  dangerSoftBg: "rgba(255, 85, 54, 0.14)",
  dangerText: "#FF7259",

  textPrimary: "#F2F4F8",
  textSecondary: "#A3ACB9",
  textMuted: "#6D7687",
  divider: "#282D38",
  accentCoral: "#FF5536",
  eyebrowAccent: "#FF7B63",
  iconBlue: "#688EFF",
  iconEmerald: "#36C99B",
  primaryActionText: "#FFFFFF",
  userBubbleText: "#F2F4F8",

  windowOuterFocused: {
    ...DARK_WINDOW_SHELL,
    shadowCss:
      "drop-shadow(0 26px 58px rgba(0, 0, 0, 0.62)) drop-shadow(0 5px 16px rgba(0, 0, 0, 0.36))",
  },
  windowOuterUnfocused: {
    ...DARK_WINDOW_SHELL,
    shadowCss: "drop-shadow(0 5px 14px rgba(0, 0, 0, 0.18))",
  },
  windowInnerSheet: {
    fill: "#222732",
    rimStops: solidRim("#313746"),
    rimWidth: 1.05,
  },
  popoverSurface: {
    fill: "#1E222B",
    rimStops: solidRim("#333A4A"),
    rimWidth: 1.1,
    shadowCss: "drop-shadow(0 12px 30px rgba(0, 0, 0, 0.36))",
  },
  sidebarCardActive: {
    fill: "#242934",
    rimStops: solidRim("#333A49"),
    rimWidth: 1.05,
  },
  tabRail: {
    fill: "#13161C",
    rimStops: solidRim("#262B36"),
    rimWidth: 1,
  },
  tabActive: {
    fill: "#262B37",
    rimStops: solidRim("#363D4D"),
    rimWidth: 1,
  },
  taskbarTabFocused: {
    fill: "#252A36",
    rimStops: solidRim("#3A4255"),
    rimWidth: 1.1,
    shadowCss: "drop-shadow(0 2px 6px rgba(0, 0, 0, 0.2))",
  },
  taskbarTabOpen: {
    fill: "#1C2029",
    rimStops: solidRim("#2C3240"),
    rimWidth: 1,
  },
  taskbarTabIdle: {
    fill: "#181B23",
    rimStops: solidRim("#242935"),
    rimWidth: 1,
  },
  inputWell: {
    fill: "#181B22",
    rimStops: solidRim("#2D3341"),
    rimWidth: 1.1,
  },
  agentBubble: {
    fill: "#252A35",
    rimStops: solidRim("#323847"),
    rimWidth: 1.05,
  },
  userBubble: {
    fill: "#2D3342",
    rimStops: solidRim("#3C4457"),
    rimWidth: 1.05,
  },
  primaryAction: {
    fill: "#FF5536",
    rimStops: solidRim("#E04528"),
    rimWidth: 1,
  },
  dangerAction: {
    fill: "rgba(255, 85, 54, 0.14)",
    rimStops: solidRim("rgba(255, 85, 54, 0.35)"),
    rimWidth: 1,
  },
  pillControl: {
    fill: "#212631",
    rimStops: solidRim("#303746"),
    rimWidth: 1,
  },
};

export const THEME_MAP: Record<ThemeMode, ThemeTokens> = {
  light: LIGHT_THEME,
  dark: DARK_THEME,
};

export const ThemeContext = createContext<ThemeTokens>(LIGHT_THEME);

export function useTheme(): ThemeTokens {
  return useContext(ThemeContext);
}
