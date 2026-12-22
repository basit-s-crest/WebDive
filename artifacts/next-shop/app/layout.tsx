import type { Metadata } from "next";
import Link from "next/link";
import Script from "next/script";
import type { ReactNode } from "react";

export const metadata: Metadata = { title: { default: "Trailhead", template: "%s | Trailhead" } };

export default function Layout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <nav>
          <Link href="/">Home</Link> <Link href="/products">Gear</Link> <Link href="/pricing">Membership</Link>
        </nav>
        <main>{children}</main>
        <Script src="/webdive.js" data-manifest="/webdive.manifest.json" data-log="http://localhost:4199/next-shop" />
      </body>
    </html>
  );
}
