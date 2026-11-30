import {
  Role,
  formatPhone,
  PhoneValidationError,
  type UserItem,
  type UserListQuery,
} from "@ddcrm/shared";
import { useQueryClient } from "@tanstack/react-query";
import { createFileRoute, useRouteContext } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { useAreasControllerList } from "@/api/generated/areas/areas";
import {
  getUsersControllerListQueryKey,
  useUsersControllerCreate,
  useUsersControllerList,
  useUsersControllerResetPassword,
  useUsersControllerUpdate,
} from "@/api/generated/users/users";
import { isApiRequestError } from "@/api/mutator";
import { CheckboxGroup } from "@/components/checkbox-group";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { Drawer } from "@/components/drawer";
import { FormField } from "@/components/form-field";
import {
  ListSearchInput,
  ListToolbar,
  listFilterControlClass,
  MobileListCard,
  PrimaryNewButton,
  ResponsiveList,
} from "@/components/list-chrome";
import { Pagination } from "@/components/pagination";
import {
  ActiveStatusPill,
  RolePill,
  SettingsEmptyPanel,
  SettingsLoadingRows,
} from "@/components/settings-chrome";
import { TemporaryPasswordDialog } from "@/components/temporary-password-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/_shell/settings/users")({
  component: UsersSettingsPage,
});

const PAGE_SIZE = 20;
const ROLES = [Role.ADMIN, Role.OFFICE, Role.FIELD] as const;

function formatLastLogin(iso: string | null, emDash: string): string {
  if (!iso) return emDash;
  try {
    return new Intl.DateTimeFormat("bg-BG", {
      dateStyle: "short",
      timeStyle: "short",
    }).format(new Date(iso));
  } catch {
    return emDash;
  }
}

function formatPhoneCell(phone: string | null, emDash: string): string {
  if (!phone) return emDash;
  try {
    return formatPhone(phone);
  } catch (err) {
    if (err instanceof PhoneValidationError) return phone;
    return emDash;
  }
}

function areasCellLabel(
  item: UserItem,
  t: ReturnType<typeof useTranslation<"users">>["t"],
): string {
  if (item.areas.length === 0) return t("emDash");
  if (item.areas.length <= 2) return item.areas.map((a) => a.name).join(", ");
  return t("areasSummary", { count: item.areas.length });
}

type DrawerTarget = { mode: "create" } | { mode: "edit"; item: UserItem };

function UsersSettingsPage() {
  const { t } = useTranslation("users");
  const { t: tc } = useTranslation("common");
  const { t: te } = useTranslation("errors");
  const { user: me } = useRouteContext({ from: "/_shell" });
  const queryClient = useQueryClient();

  const [page, setPage] = useState(1);
  const [search, setSearch] = useState("");
  const [roleFilter, setRoleFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [areaFilter, setAreaFilter] = useState("");

  const [drawerTarget, setDrawerTarget] = useState<DrawerTarget | null>(null);
  const [resetConfirm, setResetConfirm] = useState(false);
  const [toggleConfirm, setToggleConfirm] = useState(false);

  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [role, setRole] = useState<Role>(Role.OFFICE);
  const [areaIds, setAreaIds] = useState<string[]>([]);

  const [tempPassword, setTempPassword] = useState<{ email: string; password: string } | null>(null);

  const listQuery = useMemo((): UserListQuery => {
    const q: UserListQuery = { page, pageSize: PAGE_SIZE, isActive: undefined };
    if (search.trim()) q.search = search.trim();
    if (roleFilter) q.role = roleFilter as Role;
    if (statusFilter === "active") q.isActive = true;
    else if (statusFilter === "inactive") q.isActive = false;
    if (areaFilter) q.areaId = areaFilter;
    return q;
  }, [page, search, roleFilter, statusFilter, areaFilter]);

  const { data, isLoading, isError } = useUsersControllerList(listQuery);
  const { data: areasData } = useAreasControllerList({ page: 1, pageSize: 100, isActive: true });

  const createMutation = useUsersControllerCreate({
    mutation: { gcTime: 0 },
  });
  const updateMutation = useUsersControllerUpdate();
  const resetMutation = useUsersControllerResetPassword({
    mutation: { gcTime: 0 },
  });

  const items = data?.data.items ?? [];
  const total = data?.data.total ?? 0;
  const areaOptions = areasData?.data.items ?? [];

  const drawerOpen = drawerTarget !== null;
  const isCreate = drawerTarget?.mode === "create";
  const editing = drawerTarget?.mode === "edit" ? drawerTarget.item : null;
  const isSelf = editing?.id === me.id;

  useEffect(() => {
    if (!drawerTarget) return;
    if (drawerTarget.mode === "create") {
      setName("");
      setEmail("");
      setPhone("");
      setRole(Role.OFFICE);
      setAreaIds([]);
      return;
    }
    const item = drawerTarget.item;
    setName(item.name);
    setEmail(item.email);
    setPhone(item.phone ?? "");
    setRole(item.role);
    setAreaIds(item.areas.map((a) => a.id));
  }, [drawerTarget]);

  function showApiError(err: unknown) {
    if (isApiRequestError(err)) {
      const message = te(err.code, { defaultValue: err.message });
      toast.error(message);
      return;
    }
    toast.error(te("unknown"));
  }

  async function handleSave() {
    try {
      if (isCreate) {
        const result = await createMutation.mutateAsync({
          data: {
            email,
            name: name.trim(),
            phone: phone.trim() || null,
            role,
            ...(role === Role.FIELD ? { areaIds } : {}),
          },
        });
        await queryClient.invalidateQueries({ queryKey: getUsersControllerListQueryKey() });
        setDrawerTarget(null);
        setTempPassword({
          email: result.data.email,
          password: result.data.temporaryPassword,
        });
        return;
      }
      if (!editing) return;
      await updateMutation.mutateAsync({
        id: editing.id,
        data: {
          name: name.trim(),
          phone: phone.trim() || null,
          ...(isSelf ? {} : { role }),
          ...(role === Role.FIELD ? { areaIds } : { areaIds: [] }),
        },
      });
      await queryClient.invalidateQueries({ queryKey: getUsersControllerListQueryKey() });
      setDrawerTarget(null);
    } catch (err) {
      showApiError(err);
    }
  }

  async function handleResetPassword() {
    if (!editing) return;
    try {
      const result = await resetMutation.mutateAsync({ id: editing.id });
      setResetConfirm(false);
      setDrawerTarget(null);
      setTempPassword({
        email: editing.email,
        password: result.data.temporaryPassword,
      });
    } catch (err) {
      showApiError(err);
    }
  }

  async function handleToggleActive() {
    if (!editing) return;
    try {
      await updateMutation.mutateAsync({
        id: editing.id,
        data: { isActive: !editing.isActive },
      });
      await queryClient.invalidateQueries({ queryKey: getUsersControllerListQueryKey() });
      setToggleConfirm(false);
      setDrawerTarget(null);
    } catch (err) {
      showApiError(err);
    }
  }

  const saving = createMutation.isPending || updateMutation.isPending;

  return (
    <div>
      <ListToolbar className="mb-5 sm:items-center">
        <ListSearchInput
          aria-label={t("filters.search")}
          id="users-search"
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setPage(1);
          }}
          placeholder={t("filters.searchPlaceholder")}
        />
        <Select
          value={roleFilter || "__all"}
          onValueChange={(v) => {
            setRoleFilter(v === "__all" ? "" : v);
            setPage(1);
          }}
        >
          <SelectTrigger
            aria-label={t("filters.role")}
            className={cn(listFilterControlClass, "w-full sm:w-44")}
          >
            <SelectValue placeholder={t("filters.roleAll")} />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="__all">{t("filters.roleAll")}</SelectItem>
            {ROLES.map((r) => (
              <SelectItem key={r} value={r}>
                {t(`roles.${r}`)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select
          value={statusFilter || "__all"}
          onValueChange={(v) => {
            setStatusFilter(v === "__all" ? "" : v);
            setPage(1);
          }}
        >
          <SelectTrigger
            aria-label={t("filters.status")}
            className={cn(listFilterControlClass, "w-full sm:w-40")}
          >
            <SelectValue placeholder={t("filters.statusAll")} />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="__all">{t("filters.statusAll")}</SelectItem>
            <SelectItem value="active">{t("status.active")}</SelectItem>
            <SelectItem value="inactive">{t("status.inactive")}</SelectItem>
          </SelectContent>
        </Select>
        <Select
          value={areaFilter || "__all"}
          onValueChange={(v) => {
            setAreaFilter(v === "__all" ? "" : v);
            setPage(1);
          }}
        >
          <SelectTrigger
            aria-label={t("filters.area")}
            className={cn(listFilterControlClass, "w-full sm:w-44")}
          >
            <SelectValue placeholder={t("filters.areaAll")} />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="__all">{t("filters.areaAll")}</SelectItem>
            {areaOptions.map((a) => (
              <SelectItem key={a.id} value={a.id}>
                {a.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <div className="sm:ml-auto">
          <PrimaryNewButton onClick={() => setDrawerTarget({ mode: "create" })}>
            {t("newUser")}
          </PrimaryNewButton>
        </div>
      </ListToolbar>

      {isLoading ? (
        <SettingsLoadingRows label={t("empty")} />
      ) : isError || items.length === 0 ? (
        <SettingsEmptyPanel>
          <p className="text-sm text-[#64748B]">{t("empty")}</p>
          <PrimaryNewButton className="mt-4" onClick={() => setDrawerTarget({ mode: "create" })}>
            {t("newUser")}
          </PrimaryNewButton>
        </SettingsEmptyPanel>
      ) : (
        <>
          <ResponsiveList
            table={
              <Table className="min-w-[44rem]">
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    <TableHead>{t("columns.name")}</TableHead>
                    <TableHead>{t("columns.role")}</TableHead>
                    <TableHead>{t("columns.areas")}</TableHead>
                    <TableHead className="hidden sm:table-cell">{t("columns.phone")}</TableHead>
                    <TableHead className="hidden sm:table-cell">{t("columns.lastLogin")}</TableHead>
                    <TableHead className="text-center">{t("columns.status")}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {items.map((row) => (
                    <TableRow
                      key={row.id}
                      interactive
                      onClick={() => setDrawerTarget({ mode: "edit", item: row })}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          setDrawerTarget({ mode: "edit", item: row });
                        }
                      }}
                      tabIndex={0}
                      role="button"
                    >
                      <TableCell>
                        <div className="flex items-center gap-3">
                          <span
                            className="inline-flex size-9 shrink-0 items-center justify-center rounded-full bg-[#F1F5F9] text-xs font-semibold text-[#475569]"
                            aria-hidden="true"
                          >
                            {row.name
                              .split(/\s+/)
                              .filter(Boolean)
                              .slice(0, 2)
                              .map((p) => p[0]?.toUpperCase() ?? "")
                              .join("")}
                          </span>
                          <span className="min-w-0">
                            <span className="block truncate font-medium text-[#0F172A]">
                              {row.name}
                            </span>
                            <span className="block truncate text-xs text-[#64748B]">
                              {row.email}
                            </span>
                          </span>
                        </div>
                      </TableCell>
                      <TableCell>
                        <RolePill role={row.role}>{t(`roles.${row.role}`)}</RolePill>
                      </TableCell>
                      <TableCell className="text-[#475569]">{areasCellLabel(row, t)}</TableCell>
                      <TableCell numeric className="hidden text-[#475569] sm:table-cell">
                        {formatPhoneCell(row.phone, t("emDash"))}
                      </TableCell>
                      <TableCell numeric className="hidden text-[#64748B] sm:table-cell">
                        {formatLastLogin(row.lastLoginAt, t("emDash"))}
                      </TableCell>
                      <TableCell className="text-center">
                        <ActiveStatusPill
                          active={row.isActive}
                          activeLabel={t("status.active")}
                          inactiveLabel={t("status.inactive")}
                        />
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            }
            cards={
              <ul className="space-y-3">
                {items.map((row) => (
                  <li key={row.id}>
                    <MobileListCard onClick={() => setDrawerTarget({ mode: "edit", item: row })}>
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex min-w-0 items-center gap-3">
                          <span
                            className="inline-flex size-9 shrink-0 items-center justify-center rounded-full bg-[#F1F5F9] text-xs font-semibold text-[#475569]"
                            aria-hidden="true"
                          >
                            {row.name
                              .split(/\s+/)
                              .filter(Boolean)
                              .slice(0, 2)
                              .map((p) => p[0]?.toUpperCase() ?? "")
                              .join("")}
                          </span>
                          <span className="min-w-0">
                            <p className="truncate font-semibold text-[#0F172A]">{row.name}</p>
                            <p className="truncate text-xs text-[#64748B]">{row.email}</p>
                          </span>
                        </div>
                        <ActiveStatusPill
                          active={row.isActive}
                          activeLabel={t("status.active")}
                          inactiveLabel={t("status.inactive")}
                        />
                      </div>
                      <div className="mt-2.5 flex flex-wrap items-center gap-2">
                        <RolePill role={row.role}>{t(`roles.${row.role}`)}</RolePill>
                        <span className="truncate text-xs text-[#64748B]">
                          {areasCellLabel(row, t)}
                        </span>
                      </div>
                      <div className="mt-2.5 flex items-center justify-between gap-3 text-xs tabular-nums text-[#94A3B8]">
                        <span>{formatPhoneCell(row.phone, t("emDash"))}</span>
                        <span>{formatLastLogin(row.lastLoginAt, t("emDash"))}</span>
                      </div>
                    </MobileListCard>
                  </li>
                ))}
              </ul>
            }
          />
          <Pagination page={page} pageSize={PAGE_SIZE} total={total} onPageChange={setPage} />
        </>
      )}

      <Drawer
        open={drawerOpen}
        onOpenChange={(open) => {
          if (!open) setDrawerTarget(null);
        }}
        title={isCreate ? t("drawer.createTitle") : t("drawer.editTitle")}
        footer={
          <Button disabled={saving || !name.trim() || (isCreate && !email.trim())} onClick={handleSave}>
            {saving ? "…" : tc("actions.save")}
          </Button>
        }
      >
        <div className="flex flex-col gap-4">
          <FormField label={t("drawer.name")} required>
            <Input value={name} onChange={(e) => setName(e.target.value)} />
          </FormField>
          <FormField label={t("drawer.email")} required={isCreate}>
            <Input
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              readOnly={!isCreate}
              className={!isCreate ? "bg-bg text-ink-muted" : undefined}
            />
          </FormField>
          <FormField label={t("drawer.phone")}>
            <Input value={phone} onChange={(e) => setPhone(e.target.value)} />
          </FormField>
          <FormField label={t("drawer.role")}>
            <Select
              value={role}
              disabled={Boolean(isSelf)}
              onValueChange={(v) => {
                const next = v as Role;
                setRole(next);
                if (next !== Role.FIELD) setAreaIds([]);
              }}
            >
              <SelectTrigger title={isSelf ? t("drawer.selfModificationHint") : undefined}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {ROLES.map((r) => (
                  <SelectItem key={r} value={r}>
                    {t(`roles.${r}`)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </FormField>
          {role === Role.FIELD ? (
            <FormField
              label={t("drawer.areas")}
              hint={
                areaIds.length === 0 ? (
                  <span className="text-ink-muted">{t("drawer.noAreasHint")}</span>
                ) : undefined
              }
            >
              <CheckboxGroup
                options={areaOptions.map((a) => ({ value: a.id, label: a.name }))}
                value={areaIds}
                onChange={setAreaIds}
              />
            </FormField>
          ) : null}

          {!isCreate && editing ? (
            <div className="mt-2 border-t border-border pt-4">
              <p className="type-section mb-3 text-sm">{t("drawer.actionsSection")}</p>
              <div className="flex flex-col items-start gap-2">
                <Button variant="ghost" onClick={() => setResetConfirm(true)}>
                  {t("drawer.resetPassword")}
                </Button>
                <span title={isSelf ? t("drawer.selfModificationHint") : undefined}>
                  <Button
                    variant="ghost"
                    disabled={isSelf}
                    onClick={() => setToggleConfirm(true)}
                  >
                    {editing.isActive ? t("drawer.deactivate") : t("drawer.activate")}
                  </Button>
                </span>
              </div>
            </div>
          ) : null}
        </div>
      </Drawer>

      <ConfirmDialog
        open={resetConfirm}
        onOpenChange={setResetConfirm}
        title={t("confirm.resetPasswordTitle")}
        description={
          editing ? t("confirm.resetPasswordDescription", { name: editing.name }) : undefined
        }
        onConfirm={handleResetPassword}
        loading={resetMutation.isPending}
      />

      <ConfirmDialog
        open={toggleConfirm}
        onOpenChange={setToggleConfirm}
        title={editing?.isActive ? t("confirm.deactivateTitle") : t("confirm.activateTitle")}
        description={
          editing
            ? editing.isActive
              ? t("confirm.deactivateDescription", { name: editing.name })
              : t("confirm.activateDescription", { name: editing.name })
            : undefined
        }
        destructive={editing?.isActive}
        onConfirm={handleToggleActive}
        loading={updateMutation.isPending}
      />

      <TemporaryPasswordDialog
        open={tempPassword !== null}
        onOpenChange={(open) => {
          if (!open) setTempPassword(null);
        }}
        email={tempPassword?.email ?? ""}
        temporaryPassword={tempPassword?.password ?? ""}
      />
    </div>
  );
}