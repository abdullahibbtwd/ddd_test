import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import type { Role } from "@ddcrm/shared";
import { navItemsForRole, type NavGroup, type NavItem } from "@/config/nav";
import { cn } from "@/lib/utils";

export interface NavListProps {
  role: Role;
  /** Called after a link is clicked (used to close the mobile drawer). */
  onNavigate?: () => void;
  className?: string;
  /** Dark forest-green sidebar styling. */
  variant?: "default" | "sidebar";
}

const GROUP_ORDER: readonly NavGroup[] = [
  "overview",
  "operations",
  "finance",
  "compliance",
  "admin",
];

/** Grouped sidebar navigation. Active item uses status=active from TanStack Router Link. */
export function NavList({
  role,
  onNavigate,
  className,
  variant = "default",
}: NavListProps) {
  const { t } = useTranslation("nav");
  const items = navItemsForRole(role);
  const sidebar = variant === "sidebar";

  const sections = GROUP_ORDER.map((group) => ({
    group,
    items: items.filter((item) => item.group === group),
  })).filter((section) => section.items.length > 0);

  function renderItem(item: NavItem) {
    const Icon = item.icon;
    return (
      <li key={item.key}>
        <Link
          to={item.path}
          activeOptions={{ exact: item.path === "/" }}
          onClick={onNavigate}
          data-nav-key={item.key}
          className={cn(
            "group relative flex items-center gap-2.5 rounded-lg px-3 text-[13.5px] font-medium no-underline transition-all duration-150",
            "hover:no-underline",
            sidebar
              ? [
                  "h-9 text-[rgb(236_253_245/0.78)]",
                  "hover:bg-[rgb(255_255_255/0.08)] hover:text-[#ffffff]",
                  "data-[status=active]:bg-[rgb(255_255_255/0.14)] data-[status=active]:font-semibold data-[status=active]:text-[#ffffff]",
                  "data-[status=active]:ring-1 data-[status=active]:ring-inset data-[status=active]:ring-[rgb(255_255_255/0.16)]",
                  "data-[status=active]:shadow-[inset_0_1px_0_rgb(255_255_255/0.08)]",
                  "data-[status=active]:[&_svg]:text-accent-bright",
                ]
              : [
                  "h-9 text-ink",
                  "hover:bg-neutral-bg hover:text-ink",
                  "data-[status=active]:bg-accent-tint data-[status=active]:text-accent",
                  "data-[status=active]:hover:bg-accent-tint data-[status=active]:hover:text-accent",
                ],
          )}
        >
          <Icon
            className={cn(
              "shrink-0 transition-colors",
              sidebar
                ? "size-[17px] text-[rgb(167_243_208/0.65)] group-hover:text-[#ffffff]"
                : "size-4",
            )}
            aria-hidden="true"
          />
          <span className="truncate">{t(item.key)}</span>
        </Link>
      </li>
    );
  }

  return (
    <nav aria-label={t("primary")} className={className}>
      <div className={cn("flex flex-col", sidebar ? "gap-4" : "gap-1")}>
        {sections.map((section) => {
          const showHeading = sidebar && section.group !== "overview" && items.length > 4;
          return (
            <div key={section.group}>
              {showHeading ? (
                <p className="mb-1.5 px-3 text-[11px] font-semibold tracking-[0.06em] text-[rgb(167_243_208/0.5)] uppercase">
                  {t(`groups.${section.group}`)}
                </p>
              ) : null}
              <ul className="flex flex-col gap-0.5">
                {section.items.map(renderItem)}
              </ul>
            </div>
          );
        })}
      </div>
    </nav>
  );
}
