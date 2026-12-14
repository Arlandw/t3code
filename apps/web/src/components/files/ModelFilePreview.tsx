import { useEffect, useRef, useState } from "react";
import { msg, useGT } from "gt-react";
import {
  DownloadIcon,
  EyeIcon,
  EyeOffIcon,
  Grid3x3Icon,
  MinusIcon,
  PlusIcon,
  RotateCcwIcon,
} from "lucide-react";
import { Button } from "~/components/ui/button";
import { Popover, PopoverPopup, PopoverTitle, PopoverTrigger } from "~/components/ui/popover";
import { Separator } from "~/components/ui/separator";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { Toggle, ToggleGroup } from "~/components/ui/toggle-group";
import { m } from "~/i18n/messages";
import { FileSurfaceAction, FileSurfaceFailure, FileSurfaceLoading } from "./fileSurfaceChrome";
import { previewErrorText } from "./previewFailureMessages";
import { loadModel, parseModel } from "./cad/load";
import { format, xyz, type CameraView, type Model, type Point } from "./cad/model";
import { createViewer } from "./cad/scene";

const units = [
  ["mm", 1],
  ["cm", 10],
  ["in", 25.4],
] as const;

export type ModelPreviewProps = {
  name: string;
  sizeBytes: number;
  src?: string;
  bytes?: Uint8Array<ArrayBuffer>;
  onRetry?: () => void;
  savedView?: { current: CameraView | null } | undefined;
};

function ModelViewer({ model, source }: { model: Model; source: ModelPreviewProps }) {
  const gt = useGT();
  const viewport = useRef<HTMLDivElement>(null);
  const viewer = useRef<ReturnType<typeof createViewer> | null>(null);
  const [failed, setFailed] = useState(false);
  const [wire, setWire] = useState(false);
  const [unit, setUnit] = useState(1);
  const [hidden, setHidden] = useState<ReadonlySet<number>>(() => new Set());
  const { savedView } = source;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Release WebGL and input handlers when the preview closes or the context is lost.
  useEffect(() => {
    const container = viewport.current;
    const canvas = container?.querySelector<HTMLCanvasElement>("[data-canvas]");
    if (failed || !container || !canvas) return;
    const lost = () => setFailed(true);
    try {
      viewer.current = createViewer({
        container,
        model,
        saved: savedView?.current ?? undefined,
      });
    } catch {
      return lost();
    }
    canvas.addEventListener("webglcontextlost", lost);
    return () => {
      canvas.removeEventListener("webglcontextlost", lost);
      if (savedView && viewer.current) savedView.current = viewer.current.view();
      viewer.current?.dispose();
      viewer.current = null;
    };
  }, [model, failed, savedView]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Render on demand when display toggles change.
  useEffect(() => {
    viewer.current?.update({ wire, hidden });
  }, [wire, hidden]);

  if (failed)
    return (
      <FileSurfaceFailure
        message={gt`3D is unavailable on this browser`}
        onRetry={source.onRetry}
      />
    );

  const dimension = model.size.map((v) => v * unit) as Point;
  const visibleCount = model.parts.length - hidden.size;
  let totalArea = 0;
  let totalVolume: number | null = 0;
  for (const part of model.parts) {
    totalArea += part.area;
    if (totalVolume !== null) totalVolume = part.volume === null ? null : totalVolume + part.volume;
  }
  const faces: [string, string, Point, string][] = [
    ["Z+", gt`Top`, [0, 0, 1], "rotateY(0deg)"],
    ["Z−", gt`Bottom`, [0, 0, -1], "rotateY(180deg)"],
    ["X+", gt`Right`, [1, 0, 0], "rotateY(90deg)"],
    ["X−", gt`Left`, [-1, 0, 0], "rotateY(-90deg)"],
    ["Y−", gt`Front`, [0, -1, 0], "rotateX(-90deg)"],
    ["Y+", gt`Back`, [0, 1, 0], "rotateX(90deg)"],
  ];

  const togglePart = (index: number) => {
    const next = new Set(hidden);
    if (!next.delete(index)) next.add(index);
    setHidden(next);
  };

  return (
    <div
      className="@container flex min-h-0 min-w-0 flex-1 flex-col bg-background text-xs tabular-nums"
      role="group"
      aria-label={source.name}
      onKeyDown={(e) => {
        const target = e.target as HTMLElement;
        if (
          e.defaultPrevented ||
          e.nativeEvent.isComposing ||
          e.altKey ||
          e.metaKey ||
          e.ctrlKey ||
          !e.currentTarget.contains(target) ||
          target.closest("textarea,select,[contenteditable=true],input")
        )
          return;
        const key = e.key.toLowerCase();
        if (key === "w" && !e.repeat) setWire((v) => !v);
        else if (key === "f") viewer.current?.fit();
        else return;
        e.preventDefault();
        e.stopPropagation();
      }}
    >
      <div className="flex min-h-10 shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border/60 px-2 py-1">
        <div className="flex items-center gap-1">
          <Button
            size="compact"
            variant={wire ? "secondary" : "ghost"}
            aria-pressed={wire}
            onClick={() => setWire((v) => !v)}
          >
            <Grid3x3Icon className="size-3.5" />
            {gt`Wireframe`}
          </Button>
          {model.parts.length > 1 ? (
            <Popover>
              <PopoverTrigger
                render={
                  <Button
                    size="compact"
                    variant="ghost-muted"
                    aria-label={`${gt`Parts`} ${visibleCount}/${model.parts.length}`}
                  />
                }
              >
                {hidden.size ? (
                  <EyeOffIcon className="size-3.5" />
                ) : (
                  <EyeIcon className="size-3.5" />
                )}
                <span>{gt`Parts`}</span>
                <span>
                  {visibleCount}/{model.parts.length}
                </span>
              </PopoverTrigger>
              <PopoverPopup width="sm" align="start" padding="compact">
                <div className="flex flex-col gap-2 text-xs">
                  <PopoverTitle>{gt`Parts`}</PopoverTitle>
                  <Button
                    size="compact"
                    variant="outline"
                    disabled={!hidden.size}
                    onClick={() => setHidden(new Set())}
                  >
                    {gt`Show all`}
                  </Button>
                  <div className="flex max-h-60 flex-col overflow-auto">
                    {Array.from(model.parts.entries(), ([i, part]) => {
                      const visible = !hidden.has(i);
                      return (
                        <Button
                          key={i}
                          size="compact"
                          className="justify-start"
                          variant={visible ? "ghost" : "ghost-muted"}
                          aria-pressed={visible}
                          disabled={visible && visibleCount === 1}
                          onClick={() => togglePart(i)}
                        >
                          {visible ? <EyeIcon /> : <EyeOffIcon />}
                          <span className="truncate">
                            {part.name === String(i + 1) ? `${gt`Part`} ${i + 1}` : part.name}
                          </span>
                        </Button>
                      );
                    })}
                  </div>
                </div>
              </PopoverPopup>
            </Popover>
          ) : null}
        </div>
        <div className="ml-auto flex items-center gap-1">
          {model.unitless ? (
            <ToggleGroup
              aria-label={gt`Assumed units`}
              value={[String(unit)]}
              onValueChange={([value]) => {
                if (value !== undefined) setUnit(Number(value));
              }}
            >
              {units.map(([label, factor]) => (
                <Toggle key={label} value={String(factor)}>
                  {label}
                </Toggle>
              ))}
            </ToggleGroup>
          ) : null}
          {source.bytes ? (
            <FileSurfaceAction
              size="xs"
              label={gt`Save model`}
              onPress={() => {
                const link = document.createElement("a");
                link.download = source.name.split(/[\\/]/).at(-1)!;
                link.href = URL.createObjectURL(new Blob([source.bytes!]));
                link.click();
                setTimeout(() => URL.revokeObjectURL(link.href), 30_000);
              }}
            >
              <DownloadIcon className="size-3.5" />
            </FileSurfaceAction>
          ) : null}
        </div>
      </div>
      <div
        ref={viewport}
        className="relative min-h-24 flex-1 overflow-hidden bg-radial from-background to-muted/50 dark:from-muted/55 dark:to-background"
      >
        <canvas
          data-canvas
          role="img"
          tabIndex={0}
          aria-keyshortcuts="F W"
          aria-label={source.name}
          className="absolute inset-0 size-full cursor-grab touch-none outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring active:cursor-grabbing"
        />
        <div className="absolute right-2 bottom-2 z-10 flex items-center rounded-lg border border-border/80 bg-background/95 p-0.5 shadow-xs">
          <FileSurfaceAction
            size="xs"
            label={gt`Zoom out`}
            onPress={() => viewer.current?.zoom(0.8)}
          >
            <MinusIcon className="size-3.5" />
          </FileSurfaceAction>
          <SharedTooltipTrigger
            label={gt`Fit view`}
            render={
              <Button
                size="xs"
                variant="ghost"
                aria-label={gt`Fit view`}
                onClick={() => viewer.current?.fit()}
              >
                <span className="min-w-9 text-center text-xs tabular-nums" data-readout />
              </Button>
            }
          />
          <FileSurfaceAction
            size="xs"
            label={gt`Zoom in`}
            onPress={() => viewer.current?.zoom(1.25)}
          >
            <PlusIcon className="size-3.5" />
          </FileSurfaceAction>
          <Separator orientation="vertical" className="mx-1 h-3.5" />
          <FileSurfaceAction
            size="xs"
            label={gt`Reset view`}
            onPress={() => viewer.current?.reset()}
          >
            <RotateCcwIcon className="size-3.5" />
          </FileSurfaceAction>
        </div>
        <div className="group/cube absolute top-5 right-5 size-10 [perspective:300px]">
          <div data-cube className="relative size-full transform-3d">
            {faces.map(([symbol, label, direction, turn]) => (
              <SharedTooltipTrigger
                key={symbol}
                label={label}
                side="left"
                render={
                  <button
                    type="button"
                    aria-label={label}
                    data-face={direction.join(",")}
                    style={{ transform: `${turn} translateZ(20px)` }}
                    className="absolute inset-0 cursor-grab touch-none rounded-sm border border-muted-foreground/65 bg-background select-none backface-hidden hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring active:cursor-grabbing"
                  />
                }
              />
            ))}
          </div>
          <div
            aria-hidden="true"
            data-cube-labels
            className="pointer-events-none absolute inset-0 select-none"
          >
            {faces.map(([symbol, , direction]) => (
              <span
                key={symbol}
                data-direction={direction.join(",")}
                className="absolute inset-0 grid place-items-center font-mono text-2xs font-semibold text-foreground"
              >
                {symbol}
              </span>
            ))}
          </div>
          <span
            aria-hidden="true"
            data-cube-focus
            className="pointer-events-none absolute top-1/2 right-full mr-4 hidden -translate-y-1/2 rounded-md border border-ring bg-background px-2 py-1 whitespace-nowrap group-has-[:focus-visible]/cube:block"
          />
        </div>
      </div>
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-x-5 gap-y-1 border-t border-border/60 px-3 py-2">
        <span dir="ltr" className="font-medium">
          {xyz(dimension)} mm
        </span>
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-muted-foreground @[310px]:gap-x-3">
          <span>
            {format(model.triangles)} {gt`triangles`}
          </span>
          <span>{format(totalArea * unit ** 2)} mm²</span>
          <span>
            {totalVolume !== null
              ? `${format((totalVolume * unit ** 3) / 1000)} cm³`
              : gt`Volume unverified`}
          </span>
        </div>
      </div>
    </div>
  );
}

export default function ModelFilePreview(props: ModelPreviewProps) {
  const [model, setModel] = useState<Model | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { bytes, src, name, sizeBytes } = props;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Terminate the parser and cancel the asset stream when the preview unmounts.
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const job = bytes
      ? parseModel({ bytes: bytes.slice().buffer, name }, signal)
      : loadModel(src!, name, sizeBytes, signal);
    void job
      .then((result) => {
        if (signal.aborted) return;
        if (result) setModel(result);
        else
          setError(
            /\.stl$/i.test(name)
              ? m(msg("This STL file has no readable mesh."))
              : m(msg("Could not parse this file.")),
          );
      })
      .catch((cause: unknown) => {
        if (!signal.aborted) setError(previewErrorText(cause, m(msg("Could not read this file."))));
      });
    return () => controller.abort();
  }, [bytes, src, name, sizeBytes]);
  if (error) return <FileSurfaceFailure message={error} onRetry={props.onRetry} />;
  return model ? <ModelViewer source={props} model={model} /> : <FileSurfaceLoading />;
}
