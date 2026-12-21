import type { Metadata } from "next";
import { Chat } from "./chat";

export const dynamic = "force-dynamic";

function getBranding() {
  const name = process.env.APP_NAME?.trim() || "홍성군청 AI 도우미";
  const path = process.env.APP_LOGO_PATH?.trim();
  const logoPath = path && /^\/(?!\/)[^\s\\]+$/.test(path) ? path : "/logo.png";
  return { name, logoPath };
}

export function generateMetadata(): Metadata {
  return { title: getBranding().name };
}

export default function Home() {
  const { name, logoPath } = getBranding();
  return <Chat appName={name} logoPath={logoPath} />;
}
