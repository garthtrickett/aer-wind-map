import { bearingFromPointer, type BearingHandle } from "./history-compass.ts";
import { shoreHandleBearing, shoreNormalFromHandle, type ShoreHandle } from "./shore-reference.ts";
import type { HistoryPanel, Proposal } from "./model.ts";

export const bindHistoryControls = (ui: HTMLElement, history: () => HistoryPanel,
  dispatch: (proposal: Proposal) => void, signal?: AbortSignal): void => {
  ui.addEventListener("input", (event) => {
    if (!(event.target instanceof HTMLInputElement) || event.target.id !== "history-map-zoom") return;
    dispatch({ kind: "historyMapZoomChanged", zoom: Number(event.target.value) });
  }, { signal });

  type CompassHandle = BearingHandle | ShoreHandle;
  const isShoreHandle = (field: CompassHandle): field is ShoreHandle => field === "shoreLineStart" || field === "shoreLineEnd";
  const changeCompassBearing = (field: CompassHandle, bearing: number): void => {
    if (isShoreHandle(field)) {
      if (history().shoreNormal !== null) dispatch({ kind: "historyShoreNormalChanged", normal: shoreNormalFromHandle(bearing, field) });
    } else if (history().criteria[field] !== bearing) {
      dispatch({ kind: "historyCriteriaChanged", criteria: { ...history().criteria, [field]: bearing } });
    }
  };
  let compassDrag: Readonly<{ pointerId: number; handle: SVGCircleElement; field: CompassHandle }> | null = null;
  const setCompassBearing = (event: PointerEvent, field: CompassHandle): void => {
    const svg = ui.querySelector<SVGSVGElement>(".history-compass-overlay");
    if (!svg) return;
    const bearing = bearingFromPointer(event, svg);
    changeCompassBearing(field, bearing);
  };

  ui.addEventListener("pointerdown", (event) => {
    if (event.button !== 0 || !(event.target instanceof Element)) return;
    const handle = event.target.closest("[data-bearing-handle], [data-shore-handle]");
    if (!(handle instanceof SVGCircleElement)) return;
    const field = (handle.dataset.bearingHandle ?? handle.dataset.shoreHandle) as CompassHandle;
    compassDrag = { pointerId: event.pointerId, handle, field };
    handle.setPointerCapture(event.pointerId);
    event.preventDefault();
  }, { signal });
  ui.addEventListener("pointermove", (event) => {
    if (!compassDrag || compassDrag.pointerId !== event.pointerId) return;
    setCompassBearing(event, compassDrag.field);
    event.preventDefault();
  }, { signal });
  ui.addEventListener("pointerup", (event) => {
    if (!compassDrag || compassDrag.pointerId !== event.pointerId) return;
    setCompassBearing(event, compassDrag.field);
    const handle = compassDrag.handle;
    compassDrag = null;
    if (handle.hasPointerCapture(event.pointerId)) handle.releasePointerCapture(event.pointerId);
    event.preventDefault();
  }, { signal });
  ui.addEventListener("pointercancel", (event) => {
    if (compassDrag?.pointerId === event.pointerId) compassDrag = null;
  }, { signal });
  ui.addEventListener("keydown", (event) => {
    if (!(event.target instanceof SVGCircleElement)) return;
    const field = (event.target.dataset.bearingHandle ?? event.target.dataset.shoreHandle) as CompassHandle | undefined;
    if (!field || !["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)) return;
    const current = isShoreHandle(field) ? shoreHandleBearing(history().shoreNormal ?? 0, field) : history().criteria[field];
    const next = event.key === "Home" ? 0 : event.key === "End" ? !isShoreHandle(field) && field.endsWith("End") ? 360 : 359
      : (current + (event.key === "ArrowLeft" || event.key === "ArrowDown" ? -1 : 1) + 360) % 360;
    changeCompassBearing(field, next);
    event.preventDefault();
  }, { signal });

};
