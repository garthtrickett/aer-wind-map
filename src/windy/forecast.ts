import { getPointForecastData, getTimezoneInfo } from "@windy/fetch";
import { groupData, type ForecastData, type ForecastDataResult } from "../forecast-alerts.ts";
import type { Point } from "../model.ts";
import type { SavedSpot } from "../saved-spots.ts";
import { conditionSource, type ConditionSource } from "../history.ts";
import { linkedSpotGroup } from "../spot-links.ts";

type Series = ForecastData["wind"];
type Payload = {
  data: { ts: number[] } & Partial<Record<string, (number | null)[]>>;
  summary?: readonly { index: number; segments: number; isFake?: boolean }[];
};
const series = (payload: Payload, timezone: string, fields: readonly string[]): Series => {
  const { data, summary = [] } = payload;
  const time: number[] = [];
  const first: (number | null)[] = [], second: (number | null)[] = [], third: (number | null)[] = [];
  const fake = summary.filter((day) => day.isFake);
  const value = (field: string | undefined, index: number) => {
    const reading = field ? data[field]?.[index] : null;
    return typeof reading === "number" && Number.isFinite(reading) && reading >= 0 ? reading : null;
  };
  data.ts.forEach((stamp, index) => {
    if (!Number.isFinite(stamp) || stamp < 1e12 || stamp / 1000 <= (time.at(-1) ?? 0) ||
      fake.some((day) => index >= day.index && index < day.index + day.segments)) return;
    time.push(stamp / 1000);
    first.push(value(fields[0], index));
    second.push(value(fields[1], index));
    third.push(value(fields[2], index));
  });
  return { timezone, time, first, second, third: fields.length === 3 ? third : null };
};

export const createWindyForecast = (signal: AbortSignal) => {
  const cache = new Map<string, { expires: number; value: Promise<Series | null> }>();
  const zones = new Map<string, Promise<string>>();
  const load = (point: Point, model: "ecmwf" | "ecmwfWaves"): Promise<Series | null> => {
    const location = { lat: point.latitude, lon: point.longitude };
    const locationKey = `${location.lat},${location.lon}`;
    const key = `${model}:${locationKey}`;
    const previous = cache.get(key);
    if (previous && previous.expires > Date.now()) return previous.value;
    let zone = zones.get(locationKey);
    if (!zone) {
      zone = getTimezoneInfo(location, new Date().toISOString()).then(({ data }) => {
        const timezone = data.TZname.replace(/^Nautical:\s*/, "");
        new Intl.DateTimeFormat("en", { timeZone: timezone });
        return timezone;
      }).catch((error) => { zones.delete(locationKey); throw error; });
      zones.set(locationKey, zone);
    }
    const options = { ...location, step: 1 as const, days: 14, extended: true, interpolate: false };
    const fetchModel = (step: 1 | 3) => getPointForecastData(model, { ...options, step }, { summary: true });
    const value = Promise.all([zone, fetchModel(1).catch((error) => {
      if (signal.aborted) throw error;
      return fetchModel(3);
    })]).then(([timezone, reply]) => {
      const fields = model === "ecmwf" ? ["wind", "windDir"] : ["swell1", "swell1Period", "swell1Dir"];
      const parsed = series(reply.data as unknown as Payload, timezone, fields);
      if (!parsed.first.some((reading) => reading !== null)) throw new Error("Forecast unavailable");
      return parsed;
    }).catch(() => { cache.delete(key); return null; });
    cache.set(key, { expires: Date.now() + 5 * 60_000, value });
    return value;
  };

  const point = async (location: Point, source: ConditionSource = "both") => {
    const [wind, swell] = await Promise.all([
      source === "swell" ? null : load(location, "ecmwf"),
      source === "wind" ? null : load(location, "ecmwfWaves"),
    ]);
    return { wind, swell };
  };
  const group = async (spot: SavedSpot, catalog: readonly SavedSpot[]): Promise<ForecastDataResult> => {
    const linked = linkedSpotGroup(spot, catalog);
    const entries = await Promise.all(linked.spots.map(async (member): Promise<[string, ForecastDataResult]> => {
      const source = conditionSource(member.criteria);
      const { wind, swell } = await point(member.point, source);
      if ((source !== "swell" && !wind) || (source !== "wind" && !swell))
        return [member.id, { ok: false, error: { kind: "unavailable" } }];
      const blank: Series = { timezone: (wind ?? swell)!.timezone, time: [], first: [], second: [], third: null };
      return [member.id, { ok: true, data: { wind: wind ?? blank, wave: swell ?? blank } }];
    }));
    return groupData(spot, catalog, new Map(entries));
  };
  return { point, group };
};
