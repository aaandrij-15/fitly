// Погода з Open-Meteo (безкоштовно, без ключа).
const CODES = {
  0: 'ясно', 1: 'переважно ясно', 2: 'мінлива хмарність', 3: 'хмарно', 45: 'туман', 48: 'туман з інеєм',
  51: 'мряка', 53: 'мряка', 55: 'сильна мряка', 56: 'крижана мряка', 57: 'крижана мряка',
  61: 'невеликий дощ', 63: 'дощ', 65: 'сильний дощ', 66: 'крижаний дощ', 67: 'крижаний дощ',
  71: 'невеликий сніг', 73: 'сніг', 75: 'сильний сніг', 77: 'снігова крупа',
  80: 'злива', 81: 'злива', 82: 'сильна злива', 85: 'снігопад', 86: 'сильний снігопад',
  95: 'гроза', 96: 'гроза з градом', 99: 'гроза з градом',
};

// Погода не має тримати програму на слабкому інтернеті: 8 секунд — і далі без неї
async function fetch8(url) {
  const c = new AbortController();
  const t = setTimeout(() => c.abort(), 8000);
  try { const r = await fetch(url, { signal: c.signal }); const j = await r.json(); return { ok: r.ok, json: async () => j }; }
  catch { throw new Error('немає зв\'язку'); } finally { clearTimeout(t); }
}

export async function geocode(city) {
  const url = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(city)}&count=1&language=uk`;
  const r = await fetch8(url);
  const j = await r.json();
  if (!j.results || !j.results.length) throw new Error('Місто не знайдено');
  const p = j.results[0];
  return { name: p.name, lat: p.latitude, lon: p.longitude };
}

export async function getWeather(place) {
  const url = `https://api.open-meteo.com/v1/forecast?latitude=${place.lat}&longitude=${place.lon}` +
    `&current=temperature_2m,apparent_temperature,weather_code,wind_speed_10m` +
    `&hourly=temperature_2m,apparent_temperature,precipitation_probability,weather_code` +
    `&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max,weather_code` +
    `&wind_speed_unit=ms&timezone=auto&forecast_days=2`;
  const r = await fetch8(url);
  if (!r.ok) throw new Error('Погода недоступна');
  const j = await r.json();
  const hours = j.hourly.time.map((t, i) => ({
    time: t.slice(11, 16), day: t.slice(0, 10),
    temp: Math.round(j.hourly.temperature_2m[i]),
    feels: Math.round(j.hourly.apparent_temperature[i]),
    rain: j.hourly.precipitation_probability[i],
    text: CODES[j.hourly.weather_code[i]] || '',
  }));
  return {
    now: {
      temp: Math.round(j.current.temperature_2m),
      feels: Math.round(j.current.apparent_temperature),
      wind: Math.round(j.current.wind_speed_10m),
      text: CODES[j.current.weather_code] || '',
    },
    tomorrow: {
      max: Math.round(j.daily.temperature_2m_max[1]),
      min: Math.round(j.daily.temperature_2m_min[1]),
      rain: j.daily.precipitation_probability_max[1],
      text: CODES[j.daily.weather_code[1]] || '',
    },
    today: {
      max: Math.round(j.daily.temperature_2m_max[0]),
      min: Math.round(j.daily.temperature_2m_min[0]),
      rain: j.daily.precipitation_probability_max[0],
      text: CODES[j.daily.weather_code[0]] || '',
    },
    hours,
  };
}

// Коротко для стиліста: ранок, день, вечір.
export function weatherSummary(w, place) {
  const today = w.hours.filter((h) => h.day === w.hours[0].day);
  const pick = (hh) => today.find((h) => h.time === hh);
  const parts = ['08:00', '13:00', '18:00', '22:00'].map(pick).filter(Boolean)
    .map((h) => `${h.time}: ${h.temp}° (відчувається ${h.feels}°), ${h.text}, дощ ${h.rain}%`);
  return `${place.name}. Зараз ${w.now.temp}° (відчувається ${w.now.feels}°), ${w.now.text}, вітер ${w.now.wind} м/с. ` +
    `За день: від ${w.today.min}° до ${w.today.max}°, ймовірність опадів ${w.today.rain}%. ${parts.join('; ')}.`;
}

// Прогноз на дати поїздки (Open-Meteo дає до 16 днів наперед). Далі — null, і Макс орієнтується на клімат.
export async function tripForecast(place, from, to) {
  const url = `https://api.open-meteo.com/v1/forecast?latitude=${place.lat}&longitude=${place.lon}` +
    `&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max,weather_code&timezone=auto&start_date=${from}&end_date=${to}`;
  const r = await fetch8(url);
  if (!r.ok) return null;
  const j = await r.json();
  if (!j.daily) return null;
  return j.daily.time.map((d, i) => `${d}: ${Math.round(j.daily.temperature_2m_min[i])}…${Math.round(j.daily.temperature_2m_max[i])}°, ${CODES[j.daily.weather_code[i]] || ''}, опади ${j.daily.precipitation_probability_max[i]}%`).join('; ');
}

// Погода на завтра — для образу на завтра і для Макса в чаті
export function weatherTomorrow(w, place) {
  const day = w.hours.find((h) => h.day !== w.hours[0].day)?.day;
  const hrs = w.hours.filter((h) => h.day === day);
  const pick = (hh) => hrs.find((h) => h.time === hh);
  const parts = ['08:00', '13:00', '18:00', '22:00'].map(pick).filter(Boolean)
    .map((h) => `${h.time}: ${h.temp}° (відчувається ${h.feels}°), ${h.text}, дощ ${h.rain}%`);
  return `${place.name}, завтра: від ${w.tomorrow.min}° до ${w.tomorrow.max}°, ${w.tomorrow.text}, ймовірність опадів ${w.tomorrow.rain}%. ${parts.join('; ')}.`;
}
