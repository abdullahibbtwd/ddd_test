import { createFileRoute } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import type { AreaItem, AreaListQuery } from "@ddcrm/shared";
import {
  getAreasControllerListQueryKey,
  useAreasControllerCreate,
  useAreasControllerGetOne,
  useAreasControllerList,
  useAreasControllerUpdate,
} from "@/api/generated/areas/areas";
import { isApiRequestError } from "@/api/mutator";
import { Drawer } from "@/components/drawer";
import { FormField } from "@/components/form-field";
import {
  ListSearchInput,
  ListToolbar,
  SoftPill,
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
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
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

export const Route = createFileRoute("/_shell/settings/areas")({
  component: AreasSettingsPage,
});

const PAGE_SIZE = 20;

type DrawerTarget = { mode: "create" } | { mode: "edit"; item: AreaItem };

function AreasSettingsPage() {
  const { t } = useTranslation("areas");
  const { t: tc } = useTranslation("common");
  const { t: te } = useTranslation("errors");
  const { t: tu } = useTranslation("users");
  const queryClient = useQueryClient();

  const [page, setPage] = useState(1);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("");

  const [drawerTarget, setDrawerTarget] = useState<DrawerTarget | null>(null);
  const [name, setName] = useState("");
  const [isActive, setIsActive] = useState(true);

  const listQuery = useMemo((): AreaListQuery => {
    const q: AreaListQuery = { page, pageSize: PAGE_SIZE, isActive: undefined };
    if (search.trim()) q.search = search.trim();
    if (statusFilter === "active") q.isActive = true;
    else if (statusFilter === "inactive") q.isActive = false;
    return q;
  }, [page, search, statusFilter]);

  const { data, isLoading, isError } = useAreasControllerList(listQuery);
  const editingId = drawerTarget?.mode === "edit" ? drawerTarget.item.id : "";
  const { data: detailData } = useAreasControllerGetOne(editingId, {
    query: { enabled: editingId.length > 0 },
  });

  const createMutation = useAreasControllerCreate();
  const updateMutation = useAreasControllerUpdate();

  const items = data?.data.items ?? [];
  const total = data?.data.total ?? 0;
  const assignedUsers = detailData?.data.users ?? [];

  const drawerOpen = drawerTarget !== null;
  const isCreate = drawerTarget?.mode === "create";

  useEffect(() => {
    if (!drawerTarget) return;
    if (drawerTarget.mode === "create") {
      setName("");
      setIsActive(true);
      return;
    }
    const item = drawerTarget.item;
    setName(item.name);
    setIsActive(item.isActive);
  }, [drawerTarget]);

  function showApiError(err: unknown) {
    if (isApiRequestError(err)) {
      toast.error(te(err.code, { defaultValue: err.message }));
      return;
    }
    toast.error(te("unknown"));
  }

  async function handleSave() {
    const trimmed = name.trim();
    if (!trimmed) return;
    try {
      if (isCreate) {
        await createMutation.mutateAsync({ data: { name: trimmed } });
      } else if (drawerTarget?.mode === "edit") {
        await updateMutation.mutateAsync({
          id: drawerTarget.item.id,
          data: { name: trimmed, isActive },
        });
      }
      await queryClient.invalidateQueries({ queryKey: getAreasControllerListQueryKey() });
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
          id="areas-search"
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setPage(1);
          }}
          placeholder={t("filters.searchPlaceholder")}
        />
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
            <SelectItem value="active">{t("filters.active")}</SelectItem>
            <SelectItem value="inactive">{t("filters.inactive")}</SelectItem>
          </SelectContent>
        </Select>
        <div className="sm:ml-auto">
          <PrimaryNewButton onClick={() => setDrawerTarget({ mode: "create" })}>
            {t("newArea")}
          </PrimaryNewButton>
        </div>
      </ListToolbar>

      {isLoading ? (
        <SettingsLoadingRows label={t("empty")} />
      ) : isError || items.length === 0 ? (
        <SettingsEmptyPanel>
          <p className="text-sm text-[#64748B]">{t("empty")}</p>
          <PrimaryNewButton className="mt-4" onClick={() => setDrawerTarget({ mode: "create" })}>
            {t("newArea")}
          </PrimaryNewButton>
        </SettingsEmptyPanel>
      ) : (
        <>
          <ResponsiveList
            table={
              <Table>
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    <TableHead>{t("columns.name")}</TableHead>
                    <TableHead numeric>{t("columns.users")}</TableHead>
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
                      <TableCell className="font-medium text-[#0F172A]">{row.name}</TableCell>
                      <TableCell numeric>
                        <span className="inline-flex justify-end">
                          <SoftPill className="tabular-nums">{row.userCount ?? 0}</SoftPill>
                        </span>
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
                        <p className="min-w-0 truncate font-semibold text-[#0F172A]">{row.name}</p>
                        <ActiveStatusPill
                          active={row.isActive}
                          activeLabel={t("status.active")}
                          inactiveLabel={t("status.inactive")}
                        />
                      </div>
                      <p className="mt-2 text-xs text-[#64748B]">
                        {t("columns.users")}:{" "}
                        <span className="font-medium tabular-nums text-[#334155]">
                          {row.userCount ?? 0}
                        </span>
                      </p>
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
          <Button disabled={saving || !name.trim()} onClick={handleSave}>
            {saving ? "…" : tc("actions.save")}
          </Button>
        }
      >
        <div className="flex flex-col gap-4">
          <FormField label={t("drawer.name")} required>
            <Input value={name} onChange={(e) => setName(e.target.value)} />
          </FormField>
          {!isCreate ? (
            <>
              <FormField label={t("drawer.active")}>
                <Checkbox checked={isActive} onCheckedChange={(v) => setIsActive(v === true)} />
              </FormField>
              <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC]/70 p-3">
                <p className="mb-2 text-xs font-semibold tracking-wider text-[#64748B] uppercase">
                  {t("drawer.assignedUsers")}
                </p>
                {assignedUsers.length === 0 ? (
                  <p className="text-sm text-[#64748B]">{t("drawer.noAssignedUsers")}</p>
                ) : (
                  <ul className="space-y-2">
                    {assignedUsers.map((u) => (
                      <li key={u.id} className="flex items-center justify-between gap-2">
                        <span className="truncate text-sm font-medium text-[#0F172A]">{u.name}</span>
                        <RolePill role={u.role}>
                          {tu(`roles.${u.role}` as "roles.ADMIN")}
                        </RolePill>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </>
          ) : null}
        </div>
      </Drawer>
    </div>
  );
}