import type { Metadata } from "next";
import { JetBrains_Mono, Inter } from "next/font/google";
import "./globals.css";
import { IngestHealthOverlay } from "@/components/hud/ingest-health-overlay";

const jetbrainsMono = JetBrains_Mono({
  subsets: ["latin"],
  variable: "--font-jetbrains-mono",
  display: "swap",
});

const inter = Inter({
  subsets: ["latin"],
  variable: "--font-inter",
  display: "swap",
});

export const metadata: Metadata = {
  metadataBase: new URL("http://localhost:3029"),
  applicationName: "AgentHive",
  title: {
    default: "AgentHive",
    template: "%s — AgentHive",
  },
  description: "Local session tracing and replay dashboard for AI coding agents.",
  manifest: "/manifest.webmanifest",
  appleWebApp: {
    capable: true,
    title: "AgentHive",
    statusBarStyle: "black-translucent",
  },
  formatDetection: {
    telephone: false,
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      className={`${jetbrainsMono.variable} ${inter.variable} app-html`}
      suppressHydrationWarning
    >
      <body className="app-body">
        {children}
        <IngestHealthOverlay />
      </body>
    </html>
  );
}
