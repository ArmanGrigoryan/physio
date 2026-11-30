import type { Role } from "@/lib/session";

/** The one project-specific file of the shell: brand, public navigation and the admin menu per role. */
export const brand = { name: "Beweeg Physio", initial: "B", tagline: "Physiotherapy · Ghent" };

export const publicNav: { path: string; key: string }[] = [
  { path: "/treatments", key: "treatments" },
  { path: "/team", key: "team" },
  { path: "/book", key: "book" },
  { path: "/contact", key: "contact" },
];

export function adminItems(role: Role): [string, string][] {
  const base: [string, string][] = [["", "dashboard"], ["/sessions", "appts"], ["/prescriptions", "rx"], ["/messages", "messages"]];
  if (role === "OWNER") return [...base, ["/team", "team"], ["/treatments", "treatments"], ["/activity", "activity"]];
  return base;
}
