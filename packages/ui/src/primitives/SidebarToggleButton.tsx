import { SidebarSimple } from "@phosphor-icons/react";
import { useTheme } from "../theme/themeTokens";
import { CircleButton } from "./Circle";

export const APP_SIDEBAR_WIDTH = {
  standalone: 184,
  embedded: 158,
};

export function SidebarToggleButton({
  collapsed,
  label,
  onToggle,
}: {
  collapsed: boolean;
  label: string;
  onToggle: () => void;
}) {
  const theme = useTheme();

  return (
    <CircleButton
      data-sidebar-toggle="true"
      size={26}
      fill={collapsed ? theme.pillControl.fill : theme.hoverBg}
      borderColor={theme.pillControl.rimStops.mid}
      borderWidth={theme.pillControl.rimWidth}
      title={label}
      aria-label={label}
      aria-expanded={!collapsed}
      onClick={onToggle}
      style={{
        color: collapsed ? theme.textSecondary : theme.textPrimary,
      }}
    >
      <SidebarSimple size={14.5} weight="duotone" aria-hidden="true" />
    </CircleButton>
  );
}
