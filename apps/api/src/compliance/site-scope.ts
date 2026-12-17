import { ErrorCode, type AppAbility, type AppAction, type AppSubject } from "@ddcrm/shared";
import { accessibleSiteWhere } from "../auth/accessible-where";
import { AppException } from "../common/errors/app.exception";
import type { Prisma } from "../generated/prisma/client";

type ScopedAction = Extract<AppAction, "create" | "read" | "update" | "renew">;

type AreaRule = {
  inverted?: boolean;
  conditions?: { siteAreaId?: { $in?: string[] } } | null;
};

/**
 * Site filter for list queries. Empty for roles whose site access is not
 * limited (ADMIN, OFFICE). FIELD is limited to assigned areas.
 */
export function restrictedSiteWhere(
  ability: AppAbility,
): Prisma.SiteWhereInput | undefined {
  const where = accessibleSiteWhere(ability);
  return Object.keys(where).length === 0 ? undefined : where;
}

/**
 * 404 when the site's area is outside the caller's rules.
 *
 * Rules are read with `rulesFor` (same approach as `accessibleSiteWhere`).
 * An unconditional allow matches any area, including a missing site.
 * A `siteAreaId: { $in }` rule matches only those areas.
 */
export function assertRecordArea(
  ability: AppAbility,
  action: ScopedAction,
  type: AppSubject,
  areaId: string | null | undefined,
): void {
  const rules = (
    ability.rulesFor(action, type) as AreaRule[]
  ).filter((rule) => !rule.inverted);
  const unrestricted = rules.some(
    (rule) => !rule.conditions || Object.keys(rule.conditions).length === 0,
  );
  if (unrestricted) return;

  const id = areaId ?? "";
  const allowed = rules.some((rule) => {
    const list = rule.conditions?.siteAreaId?.$in;
    return id !== "" && Array.isArray(list) && list.includes(id);
  });
  if (!allowed) {
    throw new AppException(ErrorCode.SITE_OUT_OF_SCOPE, "Site out of scope");
  }
}
