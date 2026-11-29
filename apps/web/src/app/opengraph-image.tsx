import { ImageResponse } from "next/og";
import { DARK_TOKENS as T } from "@/lib/dark-tokens";

export const alt = "PR Review Copilot";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

// Static: no request data, so it is rendered once at build time. Precision Console dark theme.
export default function Image() {
  return new ImageResponse(
    <div
      style={{
        width: "100%",
        height: "100%",
        display: "flex",
        flexDirection: "column",
        justifyContent: "center",
        padding: 80,
        background: T.bg,
        color: T.text,
        borderLeft: `12px solid ${T.accent}`,
      }}
    >
      <div style={{ fontSize: 88, fontWeight: 700, letterSpacing: -2 }}>PR Review Copilot</div>
      <div style={{ marginTop: 24, fontSize: 38, color: T["text-2"] }}>
        Line-level pull request reviews with a risk score, built on the Claude Agent SDK.
      </div>
    </div>,
    { ...size },
  );
}
