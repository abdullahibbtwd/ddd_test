import type { ClientSignatureSummary } from "@ddcrm/shared";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState, type PointerEvent, type RefObject } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { getVisitsControllerGetOneQueryKey } from "@/api/generated/visits/visits";
import { API_BASE_URL, apiFetch, isApiRequestError } from "@/api/mutator";
import { useAbility } from "@/auth/ability";
import { Drawer } from "@/components/drawer";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { translateApiError } from "@/lib/error-message";

type SignaturePadHandle = {
  clear: () => void;
  toDataUrl: () => string | null;
};

function SignaturePad({
  padRef,
  onInk,
}: {
  padRef: RefObject<SignaturePadHandle | null>;
  onInk: (hasInk: boolean) => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);
  const ink = useRef(false);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const prepare = (force: boolean) => {
      const rect = canvas.getBoundingClientRect();
      const cssWidth = rect.width || canvas.clientWidth || 320;
      const cssHeight = rect.height || 160;
      const ratio = Math.min(window.devicePixelRatio || 1, 2);
      const nextW = Math.max(1, Math.round(cssWidth * ratio));
      const nextH = Math.max(1, Math.round(cssHeight * ratio));
      const sized = canvas.dataset.ready === "1" && canvas.width === nextW && canvas.height === nextH;
      if (!force && (ink.current || sized)) return;
      canvas.width = nextW;
      canvas.height = nextH;
      canvas.dataset.ready = "1";
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      ctx.lineWidth = 2.2;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.strokeStyle = "#111827";
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, cssWidth, cssHeight);
      ink.current = false;
      onInk(false);
    };

    prepare(true);
    const observer = new ResizeObserver(() => prepare(false));
    observer.observe(canvas);

    padRef.current = {
      clear: () => prepare(true),
      toDataUrl: () => (ink.current ? canvas.toDataURL("image/png") : null),
    };

    return () => {
      observer.disconnect();
      padRef.current = null;
    };
  }, [onInk, padRef]);

  function point(event: PointerEvent<HTMLCanvasElement>) {
    const rect = event.currentTarget.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  }

  function onPointerDown(event: PointerEvent<HTMLCanvasElement>) {
    const ctx = canvasRef.current?.getContext("2d");
    if (!ctx) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    drawing.current = true;
    const p = point(event);
    ctx.beginPath();
    ctx.moveTo(p.x, p.y);
  }

  function onPointerMove(event: PointerEvent<HTMLCanvasElement>) {
    if (!drawing.current) return;
    const ctx = canvasRef.current?.getContext("2d");
    if (!ctx) return;
    const p = point(event);
    ctx.lineTo(p.x, p.y);
    ctx.stroke();
    if (!ink.current) {
      ink.current = true;
      onInk(true);
    }
  }

  function onPointerUp() {
    drawing.current = false;
  }

  return (
    <canvas
      ref={canvasRef}
      className="h-40 w-full touch-none rounded-md border border-border bg-white"
      data-testid="visit-signature-pad"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
    />
  );
}

export function ClientSignatureSection({
  visitId,
  clientSignature,
}: {
  visitId: string;
  clientSignature?: ClientSignatureSummary | null;
}) {
  const { t, i18n } = useTranslation("products");
  const { t: te } = useTranslation("errors");
  const ability = useAbility();
  const queryClient = useQueryClient();
  const canSign = ability.can("manage", "VisitProduct") || ability.can("manage", "all");
  const [open, setOpen] = useState(false);
  const [signedName, setSignedName] = useState("");
  const [hasInk, setHasInk] = useState(false);
  const [saving, setSaving] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [current, setCurrent] = useState<ClientSignatureSummary | null>(
    clientSignature ?? null,
  );
  const padRef = useRef<SignaturePadHandle | null>(null);

  useEffect(() => {
    setCurrent(clientSignature ?? null);
  }, [clientSignature]);

  async function refreshVisit() {
    await queryClient.invalidateQueries({
      queryKey: getVisitsControllerGetOneQueryKey(visitId),
    });
  }

  function openPad() {
    setSignedName(current?.signedName ?? "");
    setHasInk(false);
    setOpen(true);
  }

  async function save() {
    const image = padRef.current?.toDataUrl() ?? null;
    if (!image) {
      toast.error(t("signature.empty"));
      return;
    }
    if (signedName.trim() === "") {
      toast.error(t("signature.nameRequired"));
      return;
    }
    setSaving(true);
    try {
      const res = await apiFetch<{ data: ClientSignatureSummary }>(
        `/api/visits/${visitId}/client-signature`,
        {
          method: "POST",
          body: JSON.stringify({ signedName: signedName.trim(), image }),
        },
      );
      setCurrent(res.data);
      setOpen(false);
      toast.success(t("signature.saved"));
      await refreshVisit();
    } catch (error) {
      toast.error(isApiRequestError(error) ? translateApiError(te, error.code) : te("unknown"));
    } finally {
      setSaving(false);
    }
  }

  async function remove() {
    setRemoving(true);
    try {
      await apiFetch(`/api/visits/${visitId}/client-signature`, { method: "DELETE" });
      setCurrent(null);
      toast.success(t("signature.removed"));
      await refreshVisit();
    } catch (error) {
      toast.error(isApiRequestError(error) ? translateApiError(te, error.code) : te("unknown"));
    } finally {
      setRemoving(false);
    }
  }

  if (!current && !canSign) return null;

  const signedOn =
    current == null
      ? ""
      : new Intl.DateTimeFormat(i18n.language, {
          dateStyle: "medium",
          timeStyle: "short",
        }).format(new Date(current.signedAt));

  return (
    <div
      className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-border px-4 py-3"
      data-testid="visit-client-signature"
    >
      {current ? (
        <div className="flex items-center gap-3">
          <img
            src={`${API_BASE_URL}/api/visits/${visitId}/client-signature?v=${encodeURIComponent(current.signedAt)}`}
            alt=""
            className="h-14 rounded-sm border border-border bg-white"
          />
          <div className="text-sm">
            <div className="text-ink">{t("signature.signed", { name: current.signedName })}</div>
            <div className="text-ink-muted">{signedOn}</div>
          </div>
        </div>
      ) : (
        <p className="text-sm text-ink-muted">{t("signature.hint")}</p>
      )}
      {canSign ? (
        <div className="flex gap-2">
          <Button type="button" variant="secondary" size="sm" onClick={openPad} data-testid="visit-signature-open">
            {current ? t("signature.replace") : t("signature.sign")}
          </Button>
          {current ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={removing}
              onClick={() => void remove()}
              data-testid="visit-signature-remove"
            >
              {t("signature.remove")}
            </Button>
          ) : null}
        </div>
      ) : null}

      <Drawer
        open={open}
        onOpenChange={setOpen}
        title={t("signature.title")}
        description={t("signature.hint")}
        dirty={hasInk || signedName.trim() !== ""}
        footer={
          <>
            <Button type="button" variant="secondary" onClick={() => padRef.current?.clear()}>
              {t("signature.clear")}
            </Button>
            <Button
              type="button"
              disabled={saving}
              onClick={() => void save()}
              data-testid="visit-signature-save"
            >
              {t("signature.save")}
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <div className="space-y-1">
            <Label htmlFor="client-signed-name">{t("signature.name")}</Label>
            <Input
              id="client-signed-name"
              value={signedName}
              onChange={(event) => setSignedName(event.target.value)}
              maxLength={200}
              data-testid="visit-signature-name"
            />
          </div>
          {open ? <SignaturePad padRef={padRef} onInk={setHasInk} /> : null}
        </div>
      </Drawer>
    </div>
  );
}
