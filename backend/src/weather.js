// Open-Meteo, no key. WMO weather codes → short label + icon name the frontend draws.
const CODES = [
  [[0], 'Clear', 'clear'],
  [[1], 'Mostly clear', 'partly'],
  [[2], 'Partly cloudy', 'partly'],
  [[3], 'Cloudy', 'cloud'],
  [[45, 48], 'Fog', 'fog'],
  [[51, 53, 55, 56, 57], 'Drizzle', 'rain'],
  [[61, 80], 'Light rain', 'rain'],
  [[63, 65, 66, 67, 81, 82], 'Rain', 'rain'],
  [[71, 73, 75, 77, 85, 86], 'Snow', 'snow'],
  [[95, 96, 99], 'Thunderstorm', 'storm']
];

export function describe(code) {
  for (const [list, label, icon] of CODES) if (list.includes(code)) return { label, icon };
  return { label: 'Unknown', icon: 'cloud' };
}

export function weatherUrl({ latitude, longitude }, timezone) {
  const q = new URLSearchParams({
    latitude: String(latitude),
    longitude: String(longitude),
    current: 'temperature_2m,weather_code,is_day',
    daily: 'temperature_2m_max,temperature_2m_min',
    forecast_days: '1',
    timezone
  });
  return `https://api.open-meteo.com/v1/forecast?${q}`;
}

export function parseWeather(json) {
  const c = json?.current;
  if (!c || typeof c.temperature_2m !== 'number') throw new Error('no current weather in reply');
  const { label, icon } = describe(c.weather_code);
  return {
    temp: Math.round(c.temperature_2m),
    condition: label,
    icon: icon === 'clear' && c.is_day === 0 ? 'night' : icon,
    high: Math.round(json.daily?.temperature_2m_max?.[0] ?? c.temperature_2m),
    low: Math.round(json.daily?.temperature_2m_min?.[0] ?? c.temperature_2m)
  };
}

export function createWeatherSource({ location, timezone, fetchImpl = fetch }) {
  return async function load() {
    if (!location) return null;
    const res = await fetchImpl(weatherUrl(location, timezone), { signal: AbortSignal.timeout(10_000) });
    if (!res.ok) throw new Error(`weather HTTP ${res.status}`);
    return parseWeather(await res.json());
  };
}
