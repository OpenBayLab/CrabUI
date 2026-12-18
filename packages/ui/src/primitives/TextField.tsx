import React, { forwardRef } from "react";
import { useTheme, type SurfaceToken } from "../theme/themeTokens";
import { SurfaceBox } from "./Superellipse";

export interface TextFieldProps
  extends Omit<React.InputHTMLAttributes<HTMLInputElement>, "prefix" | "style"> {
  token?: SurfaceToken;
  radius?: number;
  height?: number;
  prefix?: React.ReactNode;
  monospace?: boolean;
  fontSize?: number;
  fontWeight?: number;
  containerStyle?: React.CSSProperties;
}

export const TextField = forwardRef<HTMLInputElement, TextFieldProps>(
  function TextField(
    {
      token,
      radius = 9,
      height = 32,
      prefix,
      monospace = false,
      fontSize = 12,
      fontWeight,
      containerStyle,
      ...inputProps
    },
    ref
  ) {
    const theme = useTheme();

    return (
      <SurfaceBox
        token={token ?? theme.pillControl}
        radius={radius}
        style={{ height, ...containerStyle }}
        innerStyle={{
          padding: "0 10px",
          display: "flex",
          alignItems: "center",
          gap: 7,
        }}
      >
        {prefix}
        <input
          ref={ref}
          style={{
            flex: 1,
            width: "100%",
            minWidth: 0,
            fontSize,
            fontWeight,
            fontFamily: monospace ? "var(--crabui-font-mono)" : undefined,
            color: theme.textPrimary,
          }}
          {...inputProps}
        />
      </SurfaceBox>
    );
  }
);
