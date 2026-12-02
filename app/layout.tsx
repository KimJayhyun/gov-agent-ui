import type { Metadata } from "next";
import type { ReactNode } from "react";
import "./chat-global.css";

export const metadata: Metadata = {
  title: "Gov Agent",
  description: "CLOVA Studio Gov 에이전트 채팅",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="ko">
      <body>{children}</body>
    </html>
  );
}
