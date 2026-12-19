import {
  createId,
  ErrorCode,
  type EposMyTerminalList,
  type EposTerminal,
  type EposTerminalCreate,
  type EposTerminalList,
  type EposTerminalSync,
  type EposTerminalUpdate,
} from "@ddcrm/shared";
import { Inject, Injectable, Logger } from "@nestjs/common";
import type { AuthRequestUser } from "../auth/auth.types";
import { AppException } from "../common/errors/app.exception";
import { AppConfigService } from "../config/config.service";
import { PrismaService } from "../prisma/prisma.service";
import { EposGateway, type EposRemoteTerminal } from "./epos-gateway";

type TerminalRow = {
  id: string;
  tid: string;
  label: string;
  isActive: boolean;
  online: boolean | null;
  createdAt: Date;
  assignments: Array<{ user: { id: string; name: string } }>;
};

const terminalInclude = {
  assignments: {
    include: { user: { select: { id: true, name: true } } },
  },
} as const;

@Injectable()
export class EposTerminalsService {
  private readonly logger = new Logger(EposTerminalsService.name);

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AppConfigService) private readonly config: AppConfigService,
    @Inject(EposGateway) private readonly gateway: EposGateway,
  ) {}

  async list(): Promise<EposTerminalList> {
    const rows = await this.loadRows();
    const live = await this.liveMapOrNull();
    if (live) await this.applyLive(rows, live);
    return {
      gatewayConfigured: this.config.eposConfigured,
      items: rows.map((row) => this.toItem(row)),
    };
  }

  async myTerminals(user: AuthRequestUser): Promise<EposMyTerminalList> {
    const rows = await this.assignedActive(user.id);
    const live = await this.liveMapOrNull();
    if (live) {
      for (const row of rows) {
        const remote = live.get(row.tid);
        if (!remote) continue;
        if (row.online !== remote.online) {
          await this.prisma.myposTerminal.update({
            where: { id: row.id },
            data: { online: remote.online },
          });
          row.online = remote.online;
        }
      }
    }
    const items = [...rows]
      .sort(byOnlineThenLabel)
      .map((row) => ({
        id: row.id,
        tid: row.tid,
        label: row.label,
        online: row.online === true,
      }));
    return { gatewayConfigured: this.config.eposConfigured, items };
  }

  /**
   * The terminal a payment will be sent to.
   * No assignment → 422. Several, and none chosen → 422. A chosen id must be one of theirs.
   */
  async resolveForPayment(
    userId: string,
    terminalId: string | undefined,
  ): Promise<{ id: string; tid: string; label: string }> {
    const rows = await this.assignedActive(userId);
    if (rows.length === 0) {
      throw new AppException(
        ErrorCode.NO_TERMINAL_ASSIGNED,
        "No active terminal is assigned to you",
      );
    }
    const live = await this.liveMapOrNull();
    if (live) {
      for (const row of rows) {
        const remote = live.get(row.tid);
        if (remote) row.online = remote.online;
      }
    }
    const ordered = [...rows].sort(byOnlineThenLabel);
    if (terminalId) {
      const chosen = ordered.find((row) => row.id === terminalId);
      if (!chosen) {
        throw new AppException(
          ErrorCode.NO_TERMINAL_ASSIGNED,
          "That terminal is not assigned to you",
        );
      }
      return { id: chosen.id, tid: chosen.tid, label: chosen.label };
    }
    if (ordered.length > 1) {
      throw new AppException(
        ErrorCode.TERMINAL_SELECTION_REQUIRED,
        "Choose a terminal",
      );
    }
    const only = ordered[0]!;
    return { id: only.id, tid: only.tid, label: only.label };
  }

  async create(user: AuthRequestUser, body: EposTerminalCreate): Promise<EposTerminal> {
    const userIds = await this.assertUsers(body.userIds ?? []);
    try {
      const row = await this.prisma.myposTerminal.create({
        data: {
          id: createId(),
          tid: body.tid,
          label: body.label,
          createdById: user.id,
          assignments: {
            create: userIds.map((userId) => ({ id: createId(), userId })),
          },
        },
        include: terminalInclude,
      });
      return this.toItem(row);
    } catch (error) {
      if (isUnique(error)) {
        throw new AppException(ErrorCode.CONFLICT, "A terminal with this TID already exists");
      }
      throw error;
    }
  }

  async update(id: string, body: EposTerminalUpdate): Promise<EposTerminal> {
    const existing = await this.prisma.myposTerminal.findUnique({ where: { id } });
    if (!existing) {
      throw new AppException(ErrorCode.NOT_FOUND, "Terminal not found");
    }
    const userIds = body.userIds ? await this.assertUsers(body.userIds) : null;
    await this.prisma.transaction(async (tx) => {
      if (userIds) {
        await tx.userTerminal.deleteMany({ where: { terminalId: id } });
        if (userIds.length > 0) {
          await tx.userTerminal.createMany({
            data: userIds.map((userId) => ({ id: createId(), userId, terminalId: id })),
          });
        }
      }
      await tx.myposTerminal.update({
        where: { id },
        data: {
          ...(body.label !== undefined ? { label: body.label } : {}),
          ...(body.isActive !== undefined ? { isActive: body.isActive } : {}),
        },
      });
    });
    const row = await this.prisma.myposTerminal.findUniqueOrThrow({
      where: { id },
      include: terminalInclude,
    });
    return this.toItem(row);
  }

  /** Soft-delete: the row stays so payments keep their terminal. */
  async deactivate(id: string): Promise<EposTerminal> {
    const existing = await this.prisma.myposTerminal.findUnique({ where: { id } });
    if (!existing) {
      throw new AppException(ErrorCode.NOT_FOUND, "Terminal not found");
    }
    if (existing.isActive) {
      await this.prisma.myposTerminal.update({
        where: { id },
        data: { isActive: false },
      });
    }
    const row = await this.prisma.myposTerminal.findUniqueOrThrow({
      where: { id },
      include: terminalInclude,
    });
    return this.toItem(row);
  }

  async sync(): Promise<EposTerminalSync> {
    const live = await this.gateway.listTerminals();
    const rows = await this.loadRows();
    const byTid = new Map(live.map((terminal) => [terminal.tid, terminal]));
    await this.applyLive(rows, byTid, true);
    const known = new Set(rows.map((row) => row.tid));
    return {
      items: rows.map((row) => this.toItem(row)),
      discovered: live
        .filter((terminal) => !known.has(terminal.tid))
        .map((terminal) => ({
          tid: terminal.tid,
          label: terminal.label,
          online: terminal.online,
        })),
    };
  }

  private async loadRows(): Promise<TerminalRow[]> {
    return this.prisma.myposTerminal.findMany({
      include: terminalInclude,
      orderBy: { label: "asc" },
    });
  }

  private async assignedActive(userId: string) {
    const links = await this.prisma.userTerminal.findMany({
      where: { userId, terminal: { isActive: true } },
      include: { terminal: true },
    });
    return links.map((link) => link.terminal);
  }

  /** Best-effort live status. A down gateway does not fail the list. */
  private async liveMapOrNull(): Promise<Map<string, EposRemoteTerminal> | null> {
    if (!this.config.eposConfigured) return null;
    try {
      const live = await this.gateway.listTerminals();
      return new Map(live.map((terminal) => [terminal.tid, terminal]));
    } catch (error) {
      this.logger.warn(
        `ePOS terminal status unavailable: ${error instanceof Error ? error.message : String(error)}`,
      );
      return null;
    }
  }

  /**
   * Writes online flags that differ. When `missingIsOffline` is set (sync), a
   * CRM terminal the gateway no longer lists is marked offline.
   */
  private async applyLive(
    rows: TerminalRow[],
    live: Map<string, EposRemoteTerminal>,
    missingIsOffline = false,
  ): Promise<void> {
    for (const row of rows) {
      const remote = live.get(row.tid);
      const online = remote ? remote.online : missingIsOffline ? false : row.online;
      if (online === row.online || online === null) continue;
      await this.prisma.myposTerminal.update({
        where: { id: row.id },
        data: { online },
      });
      row.online = online;
    }
  }

  private async assertUsers(userIds: string[]): Promise<string[]> {
    const unique = [...new Set(userIds)];
    if (unique.length === 0) return unique;
    const found = await this.prisma.user.findMany({
      where: { id: { in: unique }, isActive: true },
      select: { id: true },
    });
    if (found.length !== unique.length) {
      throw new AppException(
        ErrorCode.VALIDATION_FAILED,
        "One or more users are unknown or inactive",
      );
    }
    return unique;
  }

  private toItem(row: TerminalRow): EposTerminal {
    const users = [...row.assignments.map((link) => link.user)].sort((a, b) =>
      a.name.localeCompare(b.name, "bg"),
    );
    return {
      id: row.id,
      tid: row.tid,
      label: row.label,
      isActive: row.isActive,
      online: row.online === true,
      createdAt: row.createdAt.toISOString(),
      users,
    };
  }
}

function byOnlineThenLabel(
  a: { online: boolean | null; label: string },
  b: { online: boolean | null; label: string },
): number {
  const online = Number(b.online === true) - Number(a.online === true);
  if (online !== 0) return online;
  return a.label.localeCompare(b.label, "bg");
}

function isUnique(error: unknown): boolean {
  const code = (error as { code?: string }).code;
  return code === "P2002" || code === "23505";
}
