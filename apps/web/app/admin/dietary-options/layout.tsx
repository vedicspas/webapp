import type { Metadata } from "next";

export const metadata: Metadata = { title: "Dietary options" };

export default function AdminDietaryOptionsLayout({ children }: { children: React.ReactNode }) {
  return children;
}
