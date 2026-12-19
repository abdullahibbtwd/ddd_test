import { Role } from "@ddcrm/shared";
import {
  Award,
  Banknote,
  BarChart3,
  CalendarCheck,
  ClipboardList,
  CreditCard,
  FileSignature,
  FileText,
  FlaskConical,
  LayoutDashboard,
  type LucideIcon,
  MapPinned,
  Settings,
  Users,
  UtensilsCrossed,
} from "lucide-react";

export type NavPath =
  | "/"
  | "/clients"
  | "/sites"
  | "/month"
  | "/visits"
  | "/products"
  | "/invoices"
  | "/payments"
  | "/cash"
  | "/certificates"
  | "/agreements"
  | "/food"
  | "/reports"
  | "/settings";

export type NavKey =
  | "dashboard"
  | "clients"
  | "sites"
  | "month"
  | "visits"
  | "products"
  | "invoices"
  | "payments"
  | "cash"
  | "certificates"
  | "agreements"
  | "food"
  | "reports"
  | "settings";

export type NavGroup = "overview" | "operations" | "finance" | "compliance" | "admin";

export interface NavItem {
  /** i18n key in the `nav` namespace. */
  key: NavKey;
  path: NavPath;
  icon: LucideIcon;
  group: NavGroup;
  /** Roles allowed to see and open the item. */
  roles: readonly Role[];
}

const ADMIN_OFFICE: readonly Role[] = [Role.ADMIN, Role.OFFICE];
const ALL_ROLES: readonly Role[] = [Role.ADMIN, Role.OFFICE, Role.FIELD];
const COMPLIANCE_ROLES: readonly Role[] = ALL_ROLES;

/**
 * Role visibility (Task 17):
 * - ADMIN: all items
 * - OFFICE: all items, but Settings opens only the myPOS terminals page
 * - FIELD: Табло, Обекти, Този месец, Посещения, Каса, Сертификати, Договори, ХВП
 *   (compliance records only for sites in the employee's areas)
 * Task 24 (D23): «Посещения» = global visit list at /visits; create/edit stay on
 * /visits/new and /visits/:id/edit; /month stays the schedule.
 */
export const NAV_ITEMS: readonly NavItem[] = [
  { key: "dashboard", path: "/", icon: LayoutDashboard, group: "overview", roles: ALL_ROLES },
  { key: "clients", path: "/clients", icon: Users, group: "operations", roles: ADMIN_OFFICE },
  { key: "sites", path: "/sites", icon: MapPinned, group: "operations", roles: ALL_ROLES },
  { key: "month", path: "/month", icon: CalendarCheck, group: "operations", roles: ALL_ROLES },
  { key: "visits", path: "/visits", icon: ClipboardList, group: "operations", roles: ALL_ROLES },
  { key: "products", path: "/products", icon: FlaskConical, group: "operations", roles: ADMIN_OFFICE },
  { key: "invoices", path: "/invoices", icon: FileText, group: "finance", roles: ADMIN_OFFICE },
  { key: "payments", path: "/payments", icon: CreditCard, group: "finance", roles: ADMIN_OFFICE },
  { key: "cash", path: "/cash", icon: Banknote, group: "finance", roles: ALL_ROLES },
  { key: "certificates", path: "/certificates", icon: Award, group: "compliance", roles: COMPLIANCE_ROLES },
  { key: "agreements", path: "/agreements", icon: FileSignature, group: "compliance", roles: COMPLIANCE_ROLES },
  { key: "food", path: "/food", icon: UtensilsCrossed, group: "compliance", roles: COMPLIANCE_ROLES },
  { key: "reports", path: "/reports", icon: BarChart3, group: "compliance", roles: ADMIN_OFFICE },
  { key: "settings", path: "/settings", icon: Settings, group: "admin", roles: ADMIN_OFFICE },
];

export function navItemsForRole(role: Role): readonly NavItem[] {
  return NAV_ITEMS.filter((item) => item.roles.includes(role));
}

export function matchNavItem(pathname: string): NavItem | undefined {
  const normalized = pathname === "" ? "/" : pathname;
  if (normalized === "/") return NAV_ITEMS[0];
  return NAV_ITEMS.find(
    (item) =>
      item.path !== "/" &&
      (normalized === item.path || normalized.startsWith(`${item.path}/`)),
  );
}

export type HomePath = "/";

export function homePathForRole(_role: Role): HomePath {
  return "/";
}

export function canAccessPath(role: Role, path: string): boolean {
  const normalized = path === "" ? "/" : path;
  // Settings / invoices / reports sub-routes inherit the parent nav role gate.
  const settingsMatch = normalized === "/settings" || normalized.startsWith("/settings/");
  // OFFICE may open Settings only to manage myPOS terminals.
  if (settingsMatch && role === Role.OFFICE) {
    return (
      normalized === "/settings" ||
      normalized === "/settings/" ||
      normalized === "/settings/mypos" ||
      normalized.startsWith("/settings/mypos/")
    );
  }
  const invoicesMatch = normalized === "/invoices" || normalized.startsWith("/invoices/");
  const reportsMatch = normalized === "/reports" || normalized.startsWith("/reports/");
  const item = settingsMatch
    ? NAV_ITEMS.find((nav) => nav.path === "/settings")
    : invoicesMatch
      ? NAV_ITEMS.find((nav) => nav.path === "/invoices")
      : reportsMatch
        ? NAV_ITEMS.find((nav) => nav.path === "/reports")
        : NAV_ITEMS.find((nav) => nav.path === normalized);
  if (!item) {
    // Non-nav routes (e.g. /change-password, /dev/styleguide) are not role-gated here.
    return true;
  }
  return item.roles.includes(role);
}
