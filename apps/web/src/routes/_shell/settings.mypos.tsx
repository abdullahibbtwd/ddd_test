import { useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import type {
  EposTerminalDtoOutput,
  EposTerminalSyncDtoOutputDiscoveredItem,
} from "@/api/generated/model";
import {
  getMyposTerminalsControllerListTerminalsQueryKey,
  useMyposTerminalsControllerCreateTerminal,
  useMyposTerminalsControllerDeactivateTerminal,
  useMyposTerminalsControllerListTerminals,
  useMyposTerminalsControllerSyncTerminals,
  useMyposTerminalsControllerUpdateTerminal,
} from "@/api/generated/mypos/mypos";
import { useUsersControllerList } from "@/api/generated/users/users";
import { isApiRequestError } from "@/api/mutator";
import { CheckboxGroup } from "@/components/checkbox-group";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { Drawer } from "@/components/drawer";
import { FormField } from "@/components/form-field";
import {
  ListToolbar,
  MobileListCard,
  PrimaryNewButton,
  ResponsiveList,
} from "@/components/list-chrome";
import {
  ActiveStatusPill,
  SettingsEmptyPanel,
  SettingsLoadingRows,
} from "@/components/settings-chrome";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { translateApiError } from "@/lib/error-message";

export const Route = createFileRoute("/_shell/settings/mypos")({
  component: MyposTerminalsPage,
});

type Draft = {
  mode: "create" | "edit";
  id?: string;
  tid: string;
  label: string;
  userIds: string[];
  isActive: boolean;
};

const EMPTY: Draft = { mode: "create", tid: "", label: "", userIds: [], isActive: true };

function MyposTerminalsPage() {
  const { t } = useTranslation("payments");
  const { t: te } = useTranslation("errors");
  const queryClient = useQueryClient();
  const list = useMyposTerminalsControllerListTerminals();
  const users = useUsersControllerList({ page: 1, pageSize: 100, isActive: true });
  const [draft, setDraft] = useState<Draft | null>(null);
  const [deactivateId, setDeactivateId] = useState<string | null>(null);
  const [discovered, setDiscovered] = useState<EposTerminalSyncDtoOutputDiscoveredItem[]>([]);
  const [picker, setPicker] = useState<EposTerminalSyncDtoOutputDiscoveredItem[]>([]);

  const items = list.data?.data.items ?? [];
  const userOptions = (users.data?.data.items ?? []).map((user) => ({
    value: user.id,
    label: user.name,
  }));

  async function refresh() {
    await queryClient.invalidateQueries({
      queryKey: getMyposTerminalsControllerListTerminalsQueryKey(),
    });
  }

  function fail(error: unknown) {
    toast.error(isApiRequestError(error) ? translateApiError(te, error.code) : te("unknown"));
  }

  const sync = useMyposTerminalsControllerSyncTerminals({
    mutation: {
      onSuccess: async (res) => {
        setDiscovered(res.data.discovered);
        setPicker(res.data.discovered);
        toast.success(t("terminals.synced"));
        await refresh();
      },
      onError: fail,
    },
  });

  const create = useMyposTerminalsControllerCreateTerminal({
    mutation: {
      onSuccess: async () => {
        toast.success(t("terminals.saved"));
        setDraft(null);
        setDiscovered((rows) => rows.filter((row) => row.tid !== draft?.tid));
        await refresh();
      },
      onError: fail,
    },
  });

  const update = useMyposTerminalsControllerUpdateTerminal({
    mutation: {
      onSuccess: async () => {
        toast.success(t("terminals.saved"));
        setDraft(null);
        await refresh();
      },
      onError: fail,
    },
  });

  const deactivate = useMyposTerminalsControllerDeactivateTerminal({
    mutation: {
      onSuccess: async () => {
        toast.success(t("terminals.deactivated"));
        setDeactivateId(null);
        await refresh();
      },
      onError: fail,
    },
  });

  function openEdit(row: EposTerminalDtoOutput) {
    setDraft({
      mode: "edit",
      id: row.id,
      tid: row.tid,
      label: row.label,
      userIds: row.users.map((user) => user.id),
      isActive: row.isActive,
    });
  }

  async function save() {
    if (!draft) return;
    try {
      if (draft.mode === "create") {
        await create.mutateAsync({
          data: { tid: draft.tid.trim(), label: draft.label.trim(), userIds: draft.userIds },
        });
        return;
      }
      if (!draft.id) return;
      await update.mutateAsync({
        id: draft.id,
        data: { label: draft.label.trim(), isActive: draft.isActive, userIds: draft.userIds },
      });
    } catch {
      // The mutation onError already shows the toast.
    }
  }

  return (
    <div className="space-y-4" data-testid="mypos-terminals">
      <ListToolbar>
        <PrimaryNewButton data-testid="mypos-terminal-add" onClick={() => setDraft(EMPTY)}>
          {t("terminals.add")}
        </PrimaryNewButton>
        <Button
          type="button"
          variant="secondary"
          data-testid="mypos-terminal-sync"
          disabled={sync.isPending}
          onClick={() => {
            void sync.mutateAsync().catch(() => undefined);
          }}
        >
          {t("terminals.sync")}
        </Button>
      </ListToolbar>

      {discovered.map((row) => (
        <div
          key={row.tid}
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-surface px-4 py-3 text-sm"
          data-testid="mypos-terminal-discovered"
        >
          <p>
            {t("terminals.foundNew")}{" "}
            <span className="font-medium">
              {row.label} ({row.tid})
            </span>
          </p>
          <Button
            type="button"
            size="sm"
            data-testid={`mypos-terminal-add-${row.tid}`}
            onClick={() =>
              setDraft({ ...EMPTY, tid: row.tid, label: row.label || row.tid })
            }
          >
            {t("terminals.addFound")}
          </Button>
        </div>
      ))}

      {list.isLoading ? (
        <SettingsLoadingRows label={t("terminals.tab")} />
      ) : items.length === 0 ? (
        <SettingsEmptyPanel>{t("terminals.empty")}</SettingsEmptyPanel>
      ) : (
        <ResponsiveList
          table={
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t("terminals.columns.tid")}</TableHead>
                  <TableHead>{t("terminals.columns.label")}</TableHead>
                  <TableHead>{t("terminals.columns.users")}</TableHead>
                  <TableHead>{t("terminals.columns.status")}</TableHead>
                  <TableHead>{t("terminals.columns.actions")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {items.map((row) => (
                  <TableRow key={row.id} data-testid={`mypos-terminal-row-${row.tid}`}>
                    <TableCell className="font-mono">{row.tid}</TableCell>
                    <TableCell>{row.label}</TableCell>
                    <TableCell>
                      {row.users.map((user) => user.name).join(", ") || "—"}
                    </TableCell>
                    <TableCell>
                      <ActiveStatusPill
                        active={row.online}
                        activeLabel={t("terminals.online")}
                        inactiveLabel={t("terminals.offline")}
                      />
                      {row.isActive ? null : (
                        <span className="ml-2 text-xs text-ink-muted">
                          {t("terminals.inactive")}
                        </span>
                      )}
                    </TableCell>
                    <TableCell>
                      <div className="flex gap-2">
                        <Button type="button" variant="ghost" size="sm" onClick={() => openEdit(row)}>
                          {t("terminals.edit")}
                        </Button>
                        {row.isActive ? (
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            onClick={() => setDeactivateId(row.id)}
                          >
                            {t("terminals.deactivate")}
                          </Button>
                        ) : null}
                      </div>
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
                  <MobileListCard onClick={() => openEdit(row)}>
                    <p className="font-semibold">{row.label}</p>
                    <p className="font-mono text-xs text-ink-muted">{row.tid}</p>
                    <p className="mt-1 text-sm">
                      {row.users.map((user) => user.name).join(", ") || "—"}
                    </p>
                    <div className="mt-2">
                      <ActiveStatusPill
                        active={row.online}
                        activeLabel={t("terminals.online")}
                        inactiveLabel={t("terminals.offline")}
                      />
                    </div>
                  </MobileListCard>
                </li>
              ))}
            </ul>
          }
        />
      )}

      <Drawer
        open={draft != null}
        onOpenChange={(open) => {
          if (!open) setDraft(null);
        }}
        title={draft?.mode === "edit" ? t("terminals.drawer.editTitle") : t("terminals.drawer.createTitle")}
        footer={
          <Button
            type="button"
            data-testid="mypos-terminal-save"
            disabled={!draft?.tid.trim() || !draft.label.trim() || create.isPending || update.isPending}
            onClick={() => void save()}
          >
            {t("terminals.drawer.save")}
          </Button>
        }
      >
        {draft ? (
          <div className="space-y-4">
            {draft.mode === "create" ? (
              <div className="space-y-2">
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  data-testid="mypos-terminal-fetch"
                  disabled={sync.isPending}
                  onClick={() => {
                    void sync.mutateAsync().catch(() => undefined);
                  }}
                >
                  {t("terminals.drawer.fetch")}
                </Button>
                {picker.length > 0 ? (
                  <FormField label={t("terminals.drawer.discovered")}>
                    <select
                      className="h-9 w-full rounded-lg border border-border bg-surface px-2 text-sm"
                      data-testid="mypos-terminal-picker"
                      value=""
                      onChange={(event) => {
                        const found = picker.find((row) => row.tid === event.target.value);
                        if (!found) return;
                        setDraft({ ...draft, tid: found.tid, label: found.label || found.tid });
                      }}
                    >
                      <option value="">{t("terminals.drawer.pick")}</option>
                      {picker.map((row) => (
                        <option key={row.tid} value={row.tid}>
                          {row.label} ({row.tid})
                        </option>
                      ))}
                    </select>
                  </FormField>
                ) : null}
              </div>
            ) : null}
            <FormField label={t("terminals.drawer.tid")} required>
              <Input
                value={draft.tid}
                disabled={draft.mode === "edit"}
                data-testid="mypos-terminal-tid"
                onChange={(event) => setDraft({ ...draft, tid: event.target.value })}
              />
            </FormField>
            <FormField label={t("terminals.drawer.label")} required>
              <Input
                value={draft.label}
                data-testid="mypos-terminal-label"
                onChange={(event) => setDraft({ ...draft, label: event.target.value })}
              />
            </FormField>
            <FormField label={t("terminals.drawer.users")}>
              <CheckboxGroup
                options={userOptions}
                value={draft.userIds}
                onChange={(userIds) => setDraft({ ...draft, userIds })}
                searchPlaceholder={t("terminals.drawer.userSearch")}
              />
            </FormField>
            {draft.mode === "edit" ? (
              <div className="flex items-center gap-2">
                <Checkbox
                  id="mypos-terminal-active"
                  checked={draft.isActive}
                  onCheckedChange={(checked) =>
                    setDraft({ ...draft, isActive: checked === true })
                  }
                />
                <Label htmlFor="mypos-terminal-active">{t("terminals.drawer.active")}</Label>
              </div>
            ) : null}
          </div>
        ) : null}
      </Drawer>

      <ConfirmDialog
        open={deactivateId != null}
        onOpenChange={(open) => {
          if (!open) setDeactivateId(null);
        }}
        title={t("terminals.deactivate")}
        description={t("terminals.deactivateHint")}
        confirmLabel={t("terminals.deactivate")}
        destructive
        loading={deactivate.isPending}
        onConfirm={() => {
          if (deactivateId) void deactivate.mutateAsync({ id: deactivateId });
        }}
      />
    </div>
  );
}
