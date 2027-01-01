import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import Link from "next/link";
import { type ReactNode, Suspense } from "react";
import { GraphTutor } from "@/components/GraphTutor";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: { default: "Learnography", template: "%s · Learnography" },
  description: "Rigorous, bite-sized STEM learning",
};

export default function RootLayout({
  children,
}: Readonly<{ children: ReactNode }>) {
  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col">
        <nav
          aria-label="Main"
          className="flex items-center gap-6 border-b border-zinc-200 px-4 py-3 text-sm dark:border-zinc-800"
        >
          <Link href="/" className="font-semibold">
            Learnography
          </Link>
          <Link
            href="/map"
            className="text-zinc-600 hover:text-foreground dark:text-zinc-400"
          >
            Map
          </Link>
        </nav>
        {children}
        <Suspense fallback={null}>
          <GraphTutor />
        </Suspense>
      </body>
    </html>
  );
}
