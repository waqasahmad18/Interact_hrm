import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Careers — Interact Global",
  description: "Apply for open positions at Interact Global",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <body
        style={{
          margin: 0,
          fontFamily:
            "Segoe UI, system-ui, -apple-system, sans-serif",
          background: "#f4f7fb",
          color: "#0f172a",
        }}
      >
        {children}
      </body>
    </html>
  );
}
