import React, { forwardRef, useId, useLayoutEffect, useRef, useState } from "react";
import type { RimGradientStops, SurfaceToken } from "../theme/themeTokens";
import { buildSuperellipsePath } from "../utils/superellipse";

export interface SuperellipseProps
  extends Omit<React.HTMLAttributes<HTMLDivElement>, "children" | "style"> {
  children?: React.ReactNode;
  style?: React.CSSProperties;
  radius?: number;
  exponent?: number;
  fill?: string;
  rim?: boolean;
  rimColor?: string;
  rimStops?: RimGradientStops;
  rimWidth?: number;
  shadowCss?: string;
  exactSize?: { w: number; h: number };
  innerStyle?: React.CSSProperties;
}

export const Superellipse = forwardRef<HTMLDivElement, SuperellipseProps>(
  function Superellipse(
    {
      children,
      radius = 24,
      exponent = 2.85,
      fill = "transparent",
      rim = true,
      rimColor,
      rimStops,
      rimWidth = 1.1,
      shadowCss,
      exactSize,
      style,
      innerStyle,
      ...divProps
    },
    externalRef
  ) {
    const localRef = useRef<HTMLDivElement | null>(null);
    const [size, setSize] = useState<{ w: number; h: number }>({ w: 0, h: 0 });
    const rawId = useId();
    const uid = rawId.replace(/:/g, "_");

    const hasExactSize = Boolean(
      exactSize && exactSize.w > 0 && exactSize.h > 0
    );

    useLayoutEffect(() => {
      if (hasExactSize) return;
      const el = localRef.current;
      if (!el) return;

      const update = (w: number, h: number) => {
        setSize(prev => prev.w === w && prev.h === h ? prev : { w, h });
      };
      update(el.offsetWidth, el.offsetHeight);
      const ro = new ResizeObserver(([entry]) => {
        const box = entry?.borderBoxSize?.[0];
        if (box) update(box.inlineSize, box.blockSize);
        else update(el.offsetWidth, el.offsetHeight);
      });
      ro.observe(el, { box: "border-box" });
      return () => ro.disconnect();
    }, [hasExactSize]);

    const effW = hasExactSize && exactSize ? exactSize.w : size.w;
    const effH = hasExactSize && exactSize ? exactSize.h : size.h;

    const outerPathD =
      radius > 0 && effW > 0 && effH > 0
        ? buildSuperellipsePath(effW, effH, radius, exponent, 0)
        : "";

    const clipPathStr = outerPathD ? `path('${outerPathD}')` : undefined;

    const rimPathD =
      rim && radius > 0 && effW > 0 && effH > 0
        ? buildSuperellipsePath(
            effW,
            effH,
            Math.max(1, radius - rimWidth * 0.5),
            exponent,
            rimWidth * 0.5
          )
        : "";

    const solid = Boolean(rimPathD) && !/(?:gradient|url)\(/i.test(fill);
    const customGradId = `se_grad_${uid}`;
    const strokeAttr = rimStops
      ? `url(#${customGradId})`
      : rimColor ?? "rgba(128, 136, 152, 0.25)";

    // clip-path 会裁切同节点上的阴影，必须将 drop-shadow 放在外层未裁切包装节点上
    return (
      <div
        ref={(node) => {
          localRef.current = node;
          if (typeof externalRef === "function") externalRef(node);
          else if (externalRef) externalRef.current = node;
        }}
        style={{
          position: "relative",
          isolation: "isolate",
          filter: shadowCss,
          ...style,
        }}
        {...divProps}
      >
        <div
          aria-hidden="true"
          style={{
            position: "absolute",
            inset: 0,
            background: solid ? undefined : fill,
            clipPath: clipPathStr,
            pointerEvents: "none",
            zIndex: 0,
          }}
        />

        <div
          style={{
            position: "relative",
            width: "100%",
            height: "100%",
            clipPath: clipPathStr,
            zIndex: 1,
            ...innerStyle,
          }}
        >
          {children}
        </div>

        {rim && rimPathD && outerPathD && (
          <svg
            width={effW}
            height={effH}
            viewBox={`0 0 ${effW} ${effH}`}
            aria-hidden="true"
            style={{
              position: "absolute",
              inset: 0,
              pointerEvents: "none",
              zIndex: solid ? 0 : 2,
              overflow: "hidden",
            }}
          >
            {rimStops && (
              <defs>
                <linearGradient id={customGradId} x1="0%" y1="0%" x2="100%" y2="100%">
                  <stop offset="0%" stopColor={rimStops.start} />
                  <stop offset="48%" stopColor={rimStops.mid} />
                  <stop offset="100%" stopColor={rimStops.end} />
                </linearGradient>
              </defs>
            )}

            <path
              d={rimPathD}
              fill={solid ? fill : "none"}
              strokeLinejoin="round"
              stroke={strokeAttr}
              strokeWidth={rimWidth}
            />
          </svg>
        )}
      </div>
    );
  }
);

export function SurfaceBox({
  token,
  radius,
  exponent = 2.85,
  exactSize,
  style,
  innerStyle,
  children,
  ...divProps
}: Omit<React.HTMLAttributes<HTMLDivElement>, "style"> & {
  token: SurfaceToken;
  radius: number;
  exponent?: number;
  exactSize?: { w: number; h: number };
  style?: React.CSSProperties;
  innerStyle?: React.CSSProperties;
  children?: React.ReactNode;
}) {
  return (
    <Superellipse
      radius={radius}
      exponent={exponent}
      fill={token.fill}
      rim={true}
      rimStops={token.rimStops}
      rimWidth={token.rimWidth}
      shadowCss={token.shadowCss}
      exactSize={exactSize}
      style={style}
      innerStyle={innerStyle}
      {...divProps}
    >
      {children}
    </Superellipse>
  );
}
