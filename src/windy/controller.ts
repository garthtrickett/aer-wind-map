import { centerMap, map as windyMap } from "@windy/map";
import { singleclick } from "@windy/singleclick";
import store from "@windy/store";
import type { SingleClickParams } from "@windy/client/d.ts.files/singleclick.d";
import { html, nothing, render } from "lit-html";
import type * as Leaflet from "leaflet";
import { createAccountClient } from "../account.ts";
import { accountView } from "../account-view.ts";
import { loadHistoricalSpot, historyCsv, defaultHistoryCriteria } from "../history.ts";
import { loadEcwamHistory } from "../ecwam-history.ts";
import { historyView } from "../history-view.ts";
import { createHistoryMiniMap } from "../history-mini-map.ts";
import { bindHistoryControls } from "../history-controls.ts";
import { loadDay } from "../day-lookup.ts";
import { loadObservations } from "../observations.ts";
import { observationsView } from "../observations-view.ts";
import { buoyHistoryCsv, loadBuoyHistory } from "../buoy-history.ts";
import { readSavedSpots } from "../saved-spots.ts";
import { forecastAlertKey, evaluateForecastRules, scoreForecastData } from "../forecast-alerts.ts";
import { alertRulesFor } from "../alert-rules.ts";
import { forecastReadingAt, type CompassForecastData } from "../compass-forecast.ts";
import { telegramRequest, telegramSpotsKey } from "../telegram-model.ts";
import { telegramView } from "../telegram-view.ts";
import { initialState, nap, present, type Effect, type Point, type Proposal, type State } from "../model.ts";
import { compassDirection } from "../wind.ts";
import { displayDateTime } from "../dates.ts";
import { createBackendFetch } from "./backend.ts";
import { createWindyForecast } from "./forecast.ts";
import appCss from "../style.css?inline";
import leafletCss from "leaflet/dist/leaflet.css?inline";
import panelCss from "./panel.css?inline";

const pluginName = "windy-plugin-aer";
const coordinates = ({ lat, lng }: Leaflet.LatLng): Point => ({ latitude: lat, longitude: lng });
const latLng = (point: Point): Leaflet.LatLngTuple => [point.latitude, point.longitude];
const direction = (bearing: number | null) => bearing === null ? "—" : `${compassDirection(bearing)} ${Math.round(bearing)}°`;
const saveCsv = (text: string, filename: string) => {
  const url = URL.createObjectURL(new Blob([text], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url; link.download = filename; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};

export const mountAer = (host: HTMLElement) => {
  const shadow = host.shadowRoot ?? host.attachShadow({ mode: "open" });
  const style = document.createElement("style");
  const root = document.createElement("main");
  style.textContent = leafletCss + appCss.replace(/@import[^;]+;/, "").replace(":root", ":host") + panelCss;
  shadow.replaceChildren(style, root);

  const L = (window as unknown as { L: typeof Leaflet }).L;
  const map = windyMap as Leaflet.Map;
  const layer = L.layerGroup().addTo(map);
  const saved = L.layerGroup().addTo(layer);
  const observed = L.layerGroup().addTo(layer);
  const measurement = L.polyline([], { dashArray: "7 6", color: "#e5fff4", weight: 3, interactive: false }).addTo(layer);
  const scale = document.createElement("div");
  Object.assign(scale.style, {
    position: "absolute", bottom: "100px", right: "12px", zIndex: "2", pointerEvents: "none",
    height: "22px", boxSizing: "border-box", border: "2px solid white", borderTop: "none",
    background: "rgba(13,43,52,.68)", color: "white", font: "12px/18px system-ui", textAlign: "center",
    whiteSpace: "nowrap", textShadow: "0 1px 2px #11292a",
  });
  scale.setAttribute("aria-label", "Map scale");
  map.getContainer().append(scale);
  const updateScale = () => {
    const { x, y } = map.getSize();
    const right = x - 12, bottom = y - 100;
    const span = map.distance(map.containerPointToLatLng([right - 100, bottom]), map.containerPointToLatLng([right, bottom]));
    if (!(span > 0)) return;
    const power = 10 ** Math.floor(Math.log10(span));
    const round = power * (span / power >= 5 ? 5 : span / power >= 2 ? 2 : 1);
    scale.style.width = `${Math.round(round / span * 100)}px`;
    scale.textContent = round >= 1000 ? `${round / 1000} km` : `${round} m`;
  };
  const life = new AbortController();
  const fetcher = createBackendFetch(import.meta.env.AER_BACKEND_URL);
  const forecast = createWindyForecast(life.signal);
  const storage = () => window.localStorage;
  const local = readSavedSpots(storage);
  let state: State = present({ ...initialState, phase: "ready" }, local.ok
    ? { kind: "savedSpotsLoaded", spots: local.value } : { kind: "savedSpotsLoadFailed", error: local.error });
  let tab: "spots" | "account" | "observations" = "spots";
  let point: Point | null = null;
  let forecastData: CompassForecastData | null = null;
  let forecastBusy = false;
  let marker: Leaflet.Marker | null = null;
  let miniMap: ReturnType<typeof createHistoryMiniMap> | null = null;
  let miniElement: HTMLElement | null = null;
  let miniPosition = "";
  let historyRequest: { key: string; controller: AbortController } | null = null;
  let archiveRequest: AbortController | null = null;
  let archiveReady = new Set<string>();
  let measure = false;
  let distancePoints: Leaflet.LatLng[] = [];
  let distance = "";
  let generation = 0;
  let overviewScroll = 0;
  let historyTrigger: HTMLElement | null = null;

  const mapTime = () => {
    const time = store.get("timestamp");
    return typeof time === "number" && Number.isFinite(time) ? time / 1000 : Date.now() / 1000;
  };
  const reading = () => {
    const time = Math.floor(mapTime() / 3600) * 3600;
    const times = [...(forecastData?.swell?.time ?? []), ...(forecastData?.wind?.time ?? [])];
    const nearest = times.reduce((best, sample) => Math.abs(sample - time) < Math.abs(best - time) ? sample : best, Infinity);
    return Math.abs(nearest - time) <= 3 * 3600 ? forecastReadingAt(forecastData, nearest, defaultHistoryCriteria) : null;
  };
  const values = (current: ReturnType<typeof reading>) => ({
    wind: current?.wind?.speedKmh == null ? "—" : `${current.wind.speedKmh.toFixed(1)} km/h · ${direction(current.wind.direction)}`,
    swell: current?.swell?.height == null ? "—" : `${current.swell.height.toFixed(2)} m · ${current.swell.period?.toFixed(1) ?? "—"} s · ${direction(current.swell.direction)}`,
  });
  const updateFlag = () => {
    if (!marker) return;
    const content = document.createElement("div");
    const data = values(reading());
    content.textContent = forecastBusy ? "Loading forecast…" : `Wind ${data.wind} | Swell ${data.swell}`;
    marker.setTooltipContent(content);
  };
  const select = (next: Point, savedId?: string) => {
    point = next;
    forecastData = null;
    forecastBusy = true;
    marker?.remove();
    marker = L.marker(latLng(next), { draggable: true, icon: L.divIcon({
      html: '<span style="display:block;width:15px;height:15px;background:white;border:3px solid #137f6c;border-radius:50%"></span>',
      className: "", iconSize: [15, 15], iconAnchor: [8, 8],
    }) }).addTo(layer);
    marker.bindTooltip("Loading forecast…", { permanent: true, direction: "top", offset: [0, -9] });
    marker.on("dragend", () => { closeHistory(); select(coordinates(marker!.getLatLng().wrap())); });
    dispatch({ kind: "locationSelected", point: next });
    if (savedId) dispatch({ kind: "savedSpotOpened", id: savedId });
    void forecast.point(next).then((result) => {
      if (life.signal.aborted || point !== next) return;
      forecastData = result;
      forecastBusy = false;
      paint();
    });
    paint();
  };
  const openSpot = (id: string) => {
    const spot = state.savedSpots.find((item) => item.id === id);
    if (!spot) return;
    centerMap({ lat: spot.point.latitude, lon: spot.point.longitude, zoom: Math.max(8, map.getZoom()) });
    select(spot.point, id);
  };
  const closeHistory = () => {
    if (state.history.open) dispatch({ kind: "historyClosed" });
  };
  const drawDistance = (points: Leaflet.LatLng[]) => {
    measurement.setLatLngs(points);
    const meters = points.length === 2 ? map.distance(points[0], points[1]) : 0;
    distance = meters >= 1000 ? `${(meters / 1000).toFixed(2)} km` : meters > 0 ? `${Math.round(meters)} m` : "";
    paint();
  };
  const mapClick = ({ lat, lon }: SingleClickParams) => {
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return;
    const latlng = L.latLng(lat, lon);
    if (measure) {
      distancePoints = distancePoints.length === 1 ? [...distancePoints, latlng] : [latlng];
      drawDistance(distancePoints);
      return;
    }
    closeHistory();
    select(coordinates(latlng.wrap()));
  };
  const mapMove = ({ latlng }: Leaflet.LeafletMouseEvent) => {
    if (measure && distancePoints.length === 1) drawDistance([distancePoints[0], latlng]);
  };
  const observationsAtViewport = () => {
    updateScale();
    const bounds = map.getBounds();
    const wrap = (lon: number) => ((lon + 180) % 360 + 360) % 360 - 180;
    dispatch({ kind: "observationViewportChanged", zoom: map.getZoom(), bounds: {
      north: Math.min(90, bounds.getNorth()), south: Math.max(-90, bounds.getSouth()),
      west: wrap(bounds.getWest()), east: wrap(bounds.getEast()),
    } });
  };

  const mapPin = (target: Leaflet.LayerGroup, location: Leaflet.LatLngTuple, name: string,
    color: string, size: number, opened: () => void): void => {
    const dot = L.marker(location, { title: name, bubblingMouseEvents: false,
      icon: L.divIcon({ className: "", iconSize: [size, size], iconAnchor: [size / 2, size / 2],
        html: `<span style="display:block;width:${size}px;height:${size}px;box-sizing:border-box;border:2px solid white;border-radius:50%;background:${color}"></span>`,
      }),
    }).addTo(target);
    const label = document.createElement("span");
    label.textContent = name;
    dot.bindTooltip(label);
    dot.on("click", opened);
  };

  const updateMarkers = () => {
    saved.clearLayers();
    for (const spot of state.savedSpots) {
      const cached = archiveReady.has(spot.id);
      const name = cached ? `${spot.name} · history cached` : spot.name;
      mapPin(saved, latLng(spot.point), name, cached ? "#22af79" : "#f3a950", 15, () => openSpot(spot.id));
    }
  };
  const updateStations = () => {
    observed.clearLayers();
    for (const station of state.observations.data?.stations ?? []) {
      if (!state.observations.wind || state.observations.zoom < 5 || station.windSpeed === null) continue;
      const fresh = station.observedAt && Date.now() - Date.parse(station.observedAt) < 3 * 3600_000;
      const label = `${station.name} · ${(station.windSpeed * 3.6).toFixed(1)} km/h`;
      mapPin(observed, [station.latitude, station.longitude], label, fresh ? "#406edc" : "#747f8b", 11, () => {
        closeHistory();
        dispatch({ kind: "observationSelected", id: station.id });
      });
    }
  };
  const loadCacheStatus = async () => {
    archiveRequest?.abort();
    const controller = new AbortController();
    archiveRequest = controller;
    const queue = state.savedSpots.filter((spot) => spot.historyWaveSource === "ecwam");
    const ready = new Set(archiveReady);
    await Promise.all(Array.from({ length: Math.min(queue.length, 4) }, async () => {
      while (queue.length && !controller.signal.aborted) {
        const spot = queue.shift()!;
        const query = new URLSearchParams({ latitude: String(spot.point.latitude), longitude: String(spot.point.longitude),
          startYear: String(spot.startYear), endYear: String(spot.endYear) });
        try {
          const reply = await fetcher(`/api/wave-history?${query}`, { signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15_000)]) });
          if (!reply.ok) continue;
          const { progress } = await reply.json();
          if (progress?.total > 0 && progress.ready === progress.total) ready.add(spot.id);
          else ready.delete(spot.id);
        } catch { /* Keep the last confirmed state. */ }
      }
    }));
    if (controller.signal.aborted || life.signal.aborted) return;
    archiveReady = ready;
    updateMarkers();
    paint();
  };

  const refreshAlerts = async () => {
    const catalog = state.savedSpots;
    const run = ++generation;
    const spots = catalog.filter((spot) => spot.alertEnabled);
    const entries = spots.map((spot) => ({ id: spot.id, key: forecastAlertKey(spot, catalog) }));
    dispatch({ kind: "forecastAlertsStarted", generation: run, entries });
    const checks = await Promise.all(spots.map(async (spot, index) => {
      const result = await forecast.group(spot, catalog);
      const summary = result.ok ? scoreForecastData(spot, result.data, new Date()) : null;
      return summary ? { ...entries[index], ok: true as const, summary } :
        { ...entries[index], ok: false as const, error: { kind: "unavailable" as const } };
    }));
    if (run === generation) dispatch({ kind: "forecastAlertsCompleted", generation: run, checks });
  };

  const accounts = createAccountClient({ storage, fetcher,
    changed: (panel, spots, resetSession) => dispatch({ kind: "accountChanged", panel, spots, resetSession }),
  });

  function paint() {
    if (life.signal.aborted) return;
    const current = reading();
    const selected = values(current);
    const overview = html`<div class="aer-overview" ?hidden=${state.history.open}>
      <nav aria-label="AER">
        <button type="button" ?disabled=${tab === "spots"} @click=${() => changeTab("spots")}>Saved spots</button>
        <button type="button" ?disabled=${tab === "observations"} @click=${() => changeTab("observations")}>Observations</button>
        <button type="button" ?disabled=${tab === "account"} @click=${() => changeTab("account")}>Account</button>
      </nav>
      <div class="aer-tools">
        <button type="button" @click=${() => { store.set("overlay", "wind"); store.set("product", "ecmwf"); }}>Wind</button>
        <button type="button" @click=${() => { store.set("overlay", "swell1"); store.set("product", "ecmwfWaves"); }}>Primary swell</button>
        <button type="button" aria-pressed=${measure} @click=${() => { closeHistory(); measure = !measure; distancePoints = []; drawDistance([]); }}>
          ${measure ? "Clear measure" : "Measure"}
        </button>
        ${measure ? html`<output>${distance || (distancePoints.length ? "Choose the second point" : "Choose the starting point")}</output>` : nothing}
      </div>
      <section class="aer-point" aria-label="Point forecast">
        ${point ? html`
          <div class="aer-point-heading"><strong>${point.latitude.toFixed(3)}°, ${point.longitude.toFixed(3)}°</strong>
            <button type="button" data-open-history @click=${() => dispatch({ kind: "historyOpened" })}>Conditions &amp; history</button>
          </div>
          ${forecastBusy ? html`<p role="status">Loading point forecast…</p>` : html`
            <dl><dt>ECMWF wind</dt><dd>${selected.wind}</dd>
              <dt>ECMWF WAM primary swell</dt><dd>${selected.swell}</dd></dl>
            ${current && (current.wind || current.swell) ? html`<small>Forecast sample · ${displayDateTime(new Date(current.time * 1000), current.timezone)}</small>` : nothing}
            ${selected.wind === "—" || selected.swell === "—" ? html`<p>No sample at this time. Try another time on Windy’s forecast slider.</p>` : nothing}
          `}
        ` : html`<p>Pick a point on the map to check the forecast or save a spot.</p>
          <button type="button" @click=${() => select(coordinates(map.getCenter().wrap()))}>Check map centre</button>`}
      </section>
      ${tab === "spots" ? html`
        <section aria-label="Saved spots">
          ${state.savedSpots.length ? html`
            <input type="search" aria-label="Filter saved spots" placeholder="Filter saved spots"
              .value=${state.savedSpotsSearch} @input=${(event: Event) =>
                dispatch({ kind: "savedSpotsSearchChanged", query: (event.target as HTMLInputElement).value })}>
            <ul class="aer-spots">${state.savedSpots.filter((spot) => spot.name.toLowerCase().includes(state.savedSpotsSearch.toLowerCase())).map((spot) => {
              const status = state.forecastAlerts[spot.id];
              const match = status?.kind === "ready" ? evaluateForecastRules(status.summary, alertRulesFor(spot)) : null;
              return html`<li><button type="button" @click=${() => openSpot(spot.id)}>${spot.name}</button>
                ${archiveReady.has(spot.id) ? html`<small class="aer-cached">History cached</small>` : nothing}
                ${spot.alertEnabled ? html`<small>${match && status.kind === "ready" ?
                  `${status.summary.matchingDays}/${status.summary.horizonDays} days match${match.matched ? " · Threshold met" : ""}` :
                  status?.kind === "failed" ? "Forecast unavailable" : "Checking forecast…"}</small>` : nothing}</li>`;
            })}</ul>
          ` : html`<p>No saved spots yet.</p>`}
          ${state.savedSpotsError ? html`<p role="alert">Saved spots could not be read or updated.</p>` : nothing}
        </section>
        ${state.account.user ? telegramView(state.telegram, dispatch) :
          html`<button type="button" @click=${() => changeTab("account")}>Sign in for Telegram alerts</button>`}
      ` : nothing}
      ${tab === "account" ? html`${accountView(state.account, dispatch)}
        <form class="aer-login" @submit=${(event: SubmitEvent) => {
          event.preventDefault();
          const token = new FormData(event.currentTarget as HTMLFormElement).get("code");
          if (typeof token === "string") void accounts.start(token.trim());
        }}>
          <label for="aer-code">Code from your sign-in email</label>
          <input id="aer-code" name="code" autocomplete="one-time-code" required minlength="43" maxlength="43">
          <button type="submit" ?disabled=${state.account.busy}>Check code</button>
        </form>` : nothing}
      ${observationsView(state.observations, dispatch, Date.now())}
    </div>`;
    render(html`<div class="aer-panel">
      ${overview}
      ${historyView(state.history, dispatch, state.savedSpots, state.dayLookup, Date.now(),
        state.compassForecast, mapTime(), state.placeSearch, state.account, "windy")}
    </div>`, root);
    const element = root.querySelector<HTMLElement>(".history-mini-map");
    const credit = root.querySelector<HTMLElement>(".history-map-credit");
    const location = state.history.open ? state.history.point : null;
    const position = location ? latLng(location).join(",") : "";
    if (miniMap && (miniElement !== element || position !== miniPosition)) { miniMap.remove(); miniMap = null; }
    if (!miniMap && element && credit && location) {
      miniMap = createHistoryMiniMap(element, credit, location, state.history.mapZoom, null);
      miniPosition = position; miniElement = element;
    }
    miniMap?.setZoom(state.history.mapZoom);
    updateFlag();
  }

  const changeTab = (next: typeof tab) => {
    closeHistory();
    tab = next;
    if (state.observations.open !== (tab === "observations")) dispatch({ kind: "observationsToggled" });
    paint();
  };

  function dispatch(proposal: Proposal): void {
    if (life.signal.aborted) return;
    if (proposal.kind === "accountAction") { void accounts.action(proposal.action); return; }
    const previous = state;
    let next = present(previous, proposal);
    if (next === previous) return;
    if (proposal.kind === "observationsToggled" && !next.observations.open && tab === "observations") tab = "spots";
    if (next.history.open && next.history.historySwellPartition === "secondary")
      next = { ...next, history: { ...next.history, historySwellPartition: "primary" } };
    const edited = proposal.kind === "savedSpotSaved" || proposal.kind === "savedSpotRemoved" || proposal.kind === "telegramSpotRestored";
    state = edited && previous.savedSpots !== next.savedSpots ? (() => {
      const result = accounts.persist(next.savedSpots);
      return result.ok ? next : present(previous, { kind: "savedSpotsPersistFailed", error: result.error });
    })() : next;
    const historyOpened = state.history.open && !previous.history.open;
    const historyClosed = !state.history.open && previous.history.open;
    if (historyOpened) {
      overviewScroll = host.scrollTop;
      historyTrigger = shadow.activeElement instanceof HTMLElement ? shadow.activeElement : null;
    }
    if (historyRequest && (!state.history.open || state.history.requestedKey !== historyRequest.key)) {
      historyRequest.controller.abort();
      historyRequest = null;
    }
    if (proposal.kind === "accountChanged" && proposal.resetSession) {
      if (state.account.user) queueMicrotask(() => dispatch({ kind: "telegramRequested", action: "status" }));
    }
    if (state.savedSpots !== previous.savedSpots || (proposal.kind === "accountChanged" && proposal.resetSession)) {
      updateMarkers();
      void loadCacheStatus();
      state = present(state, { kind: "telegramSpotsChanged", key: telegramSpotsKey(state.savedSpots), edited });
      void refreshAlerts();
    }
    if (state.observations.data !== previous.observations.data || state.observations.zoom !== previous.observations.zoom ||
      state.observations.wind !== previous.observations.wind) updateStations();
    paint();
    if (historyOpened) {
      const panel = root.querySelector<HTMLElement>(".history-panel");
      panel?.scrollIntoView({ block: "start" });
      panel?.focus({ preventScroll: true });
    } else if (historyClosed) {
      host.scrollTop = overviewScroll;
      if (proposal.kind === "historyClosed") {
        const trigger = historyTrigger ?? root.querySelector<HTMLElement>("[data-open-history]");
        trigger?.focus({ preventScroll: true });
      }
      historyTrigger = null;
    }
    const work = nap(state);
    if (work) runEffect(work);
    const telegram = state.telegram.request;
    if (state.account.user && telegram && !telegram.started) {
      dispatch({ kind: "telegramStarted", id: telegram.id, key: telegramSpotsKey(state.savedSpots) });
      void telegramRequest(telegram.action, state.savedSpots, state.telegram.status.revision, state.account.user.id, fetcher)
        .then((reply) => dispatch({ kind: "telegramLoaded", id: telegram.id, reply }),
          (error: unknown) => dispatch({ kind: "telegramFailed", id: telegram.id,
            message: error instanceof Error ? error.message : "Telegram unavailable." }));
    }
  }

  function runEffect(effect: Effect) {
    switch (effect.kind) {
      case "loadHistory": {
        dispatch({ kind: "historyLoadStarted", key: effect.key });
        const controller = new AbortController();
        historyRequest = { key: effect.key, controller };
        // A history selection can change before its previous request completes.
        const signal = AbortSignal.any([controller.signal, life.signal]);
        const load = effect.waveSource === "ecwam"
          ? loadEcwamHistory({ ...effect, partition: "primary", prepare: !!effect.prepare, signal, fetcher,
            progress: (progress, data) => dispatch({ kind: "historyArchiveProgress", key: effect.key, progress, data }) })
          : loadHistoricalSpot({ ...effect, fetcher });
        void load.then((result) => {
          if (signal.aborted) return;
          dispatch(result.ok ? { kind: "historyLoaded", key: effect.key, data: result.value } :
            { kind: "historyFailed", key: effect.key, error: result.error });
          if (effect.waveSource) void loadCacheStatus();
        });
        break;
      }
      case "loadForecastPreview":
        dispatch({ kind: "forecastPreviewStarted", request: effect.request });
        void forecast.group(effect.spot, effect.catalog).then((result) => dispatch({
          kind: "forecastPreviewCompleted", request: effect.request, result, checkedAt: Date.now(),
        }));
        break;
      case "loadCompassForecast":
        dispatch({ kind: "compassForecastStarted", request: effect.request });
        void forecast.point(effect.point, effect.source).then((data) => dispatch({
          kind: "compassForecastCompleted", request: effect.request, checkedAt: Date.now(),
          result: data.wind || data.swell ? { ok: true, data } : { ok: false },
        }));
        break;
      case "loadDay":
        dispatch({ kind: "dayLookupStarted", request: effect.request });
        void loadDay(effect.point, effect.date, fetcher, life.signal).then((result) =>
          dispatch({ kind: "dayLookupCompleted", request: effect.request, result }));
        break;
      case "loadObservations":
        dispatch({ kind: "observationsStarted", key: effect.key });
        void loadObservations(effect.query, fetcher).then((result) => dispatch(result.ok
          ? { kind: "observationsLoaded", key: effect.key, data: result.value }
          : { kind: "observationsFailed", key: effect.key, message: result.error.message }));
        break;
      case "loadBuoyHistory":
        dispatch({ kind: "observationHistoryStarted", key: effect.key });
        void loadBuoyHistory(effect.station, effect.date, fetcher).then((result) => dispatch(result.ok
          ? { kind: "observationHistoryLoaded", key: effect.key, data: result.value }
          : { kind: "observationHistoryFailed", key: effect.key, message: result.error.message }));
        break;
      case "downloadBuoyHistory":
        saveCsv(buoyHistoryCsv(effect.data), `aer-wave-observations-${effect.data.station.code}-${effect.data.date}.csv`);
        dispatch({ kind: "observationHistoryDownloaded" });
        break;
      case "downloadHistory":
        saveCsv(historyCsv(effect.data, effect.criteria), `aer-history-${effect.data.startYear}-${effect.data.endYear}.csv`);
        dispatch({ kind: "historyDownloadCompleted" });
        break;
    }
  }

  bindHistoryControls(root, () => state.history, dispatch, life.signal);
  singleclick.on(pluginName, mapClick);
  map.on("mousemove", mapMove);
  map.on("moveend", observationsAtViewport);
  store.on("timestamp", paint);
  const timer = window.setInterval(() => {
    dispatch({ kind: "compassClockTick", now: Date.now() });
    if (state.telegram.connectUrl && state.account.user) dispatch({ kind: "telegramRequested", action: "status" });
  }, 5000);
  const refresh = window.setInterval(() => { void refreshAlerts(); dispatch({ kind: "observationsRefreshed" }); }, 5 * 60_000);
  if (["waves", "wwaves", "swell2", "swell3"].includes(store.get("overlay"))) {
    store.set("overlay", "swell1");
    store.set("product", "ecmwfWaves");
  }
  observationsAtViewport();
  updateMarkers();
  void refreshAlerts();
  void loadCacheStatus();
  void accounts.start(null);
  paint();

  return {
    open(location?: { lat?: number; lon?: number }) {
      if (typeof location?.lat === "number" && typeof location?.lon === "number")
        select({ latitude: location.lat, longitude: location.lon });
    },
    destroy() {
      life.abort();
      archiveRequest?.abort();
      window.clearInterval(timer);
      window.clearInterval(refresh);
      store.off("timestamp", paint);
      singleclick.off(pluginName, mapClick);
      map.off("mousemove", mapMove);
      map.off("moveend", observationsAtViewport);
      miniMap?.remove();
      layer.remove();
      scale.remove();
      render(nothing, root);
    },
  };
};
