const OPENWEATHER_KEY = "563807b54b045da6ebe91ca8ed5197cb";
const VISUALCROSSING_KEY = "WD6T4TYNS96YSUWPPDTGFA3DW";

let currentUnit = "c";
let favorites = JSON.parse(localStorage.getItem("favorites") || "[]");
let lastSelection = { lat: null, lon: null, name: "" };

const cityNameElement = document.getElementById("city-name");
const dateTimeElement = document.getElementById("date-time");
const iconElement = document.getElementById("weather-icon");
const temperatureElement = document.getElementById("temperature");
const descriptionElement = document.getElementById("description");

const aqiElement = document.getElementById("aqi");
const windElement = document.getElementById("wind");
const windDirElement = document.getElementById("wind-dir");
const precipElement = document.getElementById("precip");
const humidityElement = document.getElementById("humidity");
const visibilityElement = document.getElementById("visibility");

const dailyContainer = document.getElementById("daily-forecast");
const favoritesContainer = document.getElementById("favorites");

const chartCanvas = document.getElementById("hourly-chart");
const chartTooltip = document.getElementById("chart-tooltip");

const hourlyListContainer = document.getElementById("hourly-list");

let chartModel = null;

const cache = {
  current: null,
  daily: null,
  hourlyOM: null,
  hourlyVC: null,
  hourlyOWM: null,
  aqi: null,
  owmStats: null
};

function isNumber(value) {
  return typeof value === "number" && Number.isFinite(value);
}

function mustBeCoordinates(lat, lon) {
  if (!isNumber(lat) || !isNumber(lon)) {
    throw new Error("Invalid coordinates");
  }
}

function isNightNow() {
  const h = new Date().getHours();
  return h < 6 || h >= 20;
}

function celsiusToDisplay(c) {
  if (currentUnit === "f") {
    const v = Math.round((c * 9) / 5 + 32);
    return String(v) + "°F";
  }
  if (currentUnit === "k") {
    const v = Math.round(c + 273.15);
    return String(v) + "K";
  }
  const v = Math.round(c);
  return String(v) + "°C";
}

function celsiusToNumeric(c) {
  if (currentUnit === "f") {
    return (c * 9) / 5 + 32;
  }
  if (currentUnit === "k") {
    return c + 273.15;
  }
  return c;
}

function roundToHour(date) {
  const d = new Date(date);
  d.setMinutes(0, 0, 0);
  return d;
}

function buildNext24Hours() {
  const start = roundToHour(new Date());
  const out = [];
  for (let i = 0; i < 24; i += 1) {
    const t = new Date(start.getTime() + (i + 1) * 3600 * 1000);
    out.push(t);
  }
  return out;
}

function formatTick(time) {
  return time.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

function iconFromWeatherCode(code, night) {
  if (code === 0) {
    return night ? "clear-night.png" : "clear-day.png";
  }
  if (code === 1 || code === 2) {
    return night ? "partly-cloudy-night.png" : "partly-cloudy-day.png";
  }
  if (code === 3) {
    return "cloudy.png";
  }
  if (code === 45 || code === 48) {
    return "fog.png";
  }
  if ([51, 53, 55, 56, 57].includes(code)) {
    return "drizzle.png";
  }
  if ([61, 63, 65, 66, 67, 80, 81, 82].includes(code)) {
    return "rain.png";
  }
  if ([71, 73, 75, 77, 85, 86].includes(code)) {
    return "snow.png";
  }
  if ([95, 96, 99].includes(code)) {
    return "thunder.png";
  }
  return "cloudy.png";
}

function codeToText(code) {
  if (code === 0) return "Clear";
  if (code === 1 || code === 2) return "Partly cloudy";
  if (code === 3) return "Overcast";
  if (code === 45 || code === 48) return "Fog";
  if ([51, 53, 55, 56, 57].includes(code)) return "Drizzle";
  if ([61, 63, 65, 66, 67, 80, 81, 82].includes(code)) return "Rain";
  if ([71, 73, 75, 77, 85, 86].includes(code)) return "Snow";
  if ([95, 96, 99].includes(code)) return "Thunder";
  return "Clouds";
}

function applyThemeForCode(code, tempC) {
  const rainy = [61, 63, 65, 66, 67, 80, 81, 82, 95, 96, 99];
  const snowy = [71, 73, 75, 77, 85, 86];
  document.body.style.transition = "background .4s";
  const warmClear = (code === 0 || code === 1 || code === 2) && tempC >= 18;
  if (warmClear) {
    document.body.style.background = "linear-gradient(180deg, #123053, #0f2543 40%, #0b3559)";
    return;
  }
  if (rainy.includes(code)) {
    document.body.style.background = "linear-gradient(180deg, #243042, #1b2a39 45%, #162330)";
    return;
  }
  if (snowy.includes(code)) {
    document.body.style.background = "linear-gradient(180deg, #233748, #2e4961 45%, #3a5a78)";
    return;
  }
  document.body.style.background = "linear-gradient(180deg, #0b1220, #0f1b2c 40%, #0b2b48)";
}

function degreesToCompass(deg) {
  if (!isNumber(deg)) {
    return "—";
  }
  const names = [
    "N", "NNE", "NE", "ENE",
    "E", "ESE", "SE", "SSE",
    "S", "SSW", "SW", "WSW",
    "W", "WNW", "NW", "NNW"
  ];
  const i = Math.round(deg / 22.5) % 16;
  return names[i];
}

function geocodeCity(name) {
  const url = "https://geocoding-api.open-meteo.com/v1/search?name=" + encodeURIComponent(name) + "&count=1&language=en";
  return fetch(url)
    .then(function (res) { return res.json(); })
    .then(function (json) {
      if (json && json.results) {
        return json.results[0];
      }
      return null;
    });
}

function fetchOpenMeteo24h(lat, lon) {
  mustBeCoordinates(lat, lon);
  const url = "https://api.open-meteo.com/v1/forecast?latitude=" + lat + "&longitude=" + lon + "&current_weather=true&hourly=temperature_2m,weathercode&timezone=auto";
  return fetch(url)
    .then(function (res) { return res.json(); })
    .then(function (data) {
      const byIso = {};
      for (let i = 0; i < data.hourly.time.length; i += 1) {
        const key = data.hourly.time[i].slice(0, 13) + ":00";
        byIso[key] = { temp: data.hourly.temperature_2m[i], code: data.hourly.weathercode[i] };
      }
      const timeline = buildNext24Hours();
      const hourly = [];
      for (let k = 0; k < timeline.length; k += 1) {
        const d = new Date(timeline[k]);
        const keyIso = d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0") + "T" + String(d.getHours()).padStart(2, "0") + ":00";
        const hit = byIso[keyIso];
        if (hit && isNumber(hit.temp)) {
          hourly.push({ time: timeline[k], tempC: hit.temp, desc: codeToText(hit.code), code: hit.code });
        } else {
          hourly.push({ time: timeline[k], tempC: null, desc: null, code: null });
        }
      }
      const current = {
        tempC: data.current_weather.temperature,
        code: data.current_weather.weathercode,
        ws: data.current_weather.windspeed,
        wd: data.current_weather.winddirection
      };
      return { current: current, hourly: hourly };
    });
}

function fetchVisualCrossing24h(lat, lon) {
  mustBeCoordinates(lat, lon);
  let key = null;
  if (VISUALCROSSING_KEY && !VISUALCROSSING_KEY.startsWith("REPLACE_")) {
    key = VISUALCROSSING_KEY;
  } else {
    key = localStorage.getItem("vcKey") || "";
  }
  if (!key) {
    console.warn("Visual Crossing key missing");
    return Promise.resolve([]);
  }
  const url = "https://weather.visualcrossing.com/VisualCrossingWebServices/rest/services/timeline/" + lat + "," + lon + "?unitGroup=metric&include=hours&key=" + key + "&contentType=json";
  return fetch(url)
    .then(function (res) {
      if (!res.ok) return null;
      return res.json();
    })
    .then(function (json) {
      if (!json || !json.days) {
        console.warn("Visual Crossing response invalid");
        return [];
      }
      const collected = [];
      const d0 = json.days[0] && json.days[0].hours ? json.days[0].hours : [];
      const d1 = json.days[1] && json.days[1].hours ? json.days[1].hours : [];
      for (const h of d0) collected.push(h);
      for (const h of d1) collected.push(h);
      const byHour = {};
      for (const row of collected) {
        const epoch = Number(row.datetimeEpoch) * 1000;
        const hourKey = roundToHour(new Date(epoch)).getTime();
        const value = Number(row.temp);
        const desc = row.conditions || null;
        if (isNumber(value)) {
          byHour[hourKey] = { tempC: value, desc: desc };
        }
      }
      const timeline = buildNext24Hours();
      const out = [];
      for (const t of timeline) {
        const keyNum = roundToHour(t).getTime();
        const hit = byHour[keyNum];
        if (hit) {
          out.push({ time: t, tempC: hit.tempC, desc: hit.desc });
        } else {
          out.push({ time: t, tempC: null, desc: null });
        }
      }
      return out;
    });
}

function fetchOpenWeatherMap24h(lat, lon) {
  mustBeCoordinates(lat, lon);
  if (!OPENWEATHER_KEY) {
    console.warn("OpenWeatherMap key missing");
    return Promise.resolve([]);
  }
  const url = "https://api.openweathermap.org/data/2.5/forecast?lat=" + lat + "&lon=" + lon + "&units=metric&appid=" + OPENWEATHER_KEY;
  return fetch(url)
    .then(function (res) {
      if (!res.ok) {
        console.warn("OpenWeatherMap forecast request failed");
        return null;
      }
      return res.json();
    })
    .then(function (json) {
      if (!json || !json.list) {
        console.warn("OpenWeatherMap forecast invalid");
        return [];
      }
      const points = [];
      for (let i = 0; i < Math.min(24, json.list.length); i += 1) {
        const item = json.list[i];
        const timeMs = Number(item.dt) * 1000;
        const value = Number(item.main && item.main.temp);
        const desc = item.weather && item.weather[0] ? item.weather[0].description : null;
        if (isNumber(value)) {
          points.push({ t: timeMs, v: value, d: desc });
        }
      }
      if (points.length < 2) {
        return [];
      }
      const timeline = buildNext24Hours();
      const result = [];
      for (const moment of timeline) {
        const ms = moment.getTime();
        let idx = 0;
        while (idx < points.length && points[idx].t < ms) {
          idx += 1;
        }
        const p2 = points[idx] || points[points.length - 1];
        const p1 = points[idx - 1] || points[0];
        if (p1.t === p2.t) {
          result.push({ time: moment, tempC: p1.v, desc: p1.d });
        } else {
          const ratio = (ms - p1.t) / (p2.t - p1.t);
          const valueInterp = p1.v + ratio * (p2.v - p1.v);
          const descInterp = ratio < 0.5 ? p1.d : p2.d;
          result.push({ time: moment, tempC: valueInterp, desc: descInterp });
        }
      }
      return result;
    });
}

function fetchOpenMeteoDaily(lat, lon) {
  const url = "https://api.open-meteo.com/v1/forecast?latitude=" + lat + "&longitude=" + lon + "&daily=temperature_2m_max,temperature_2m_min,weathercode&timezone=auto";
  return fetch(url)
    .then(function (res) { return res.json(); })
    .then(function (json) { return json.daily; });
}

function fetchOWMCurrent(lat, lon) {
  if (!OPENWEATHER_KEY) {
    console.warn("OpenWeatherMap key missing");
    return Promise.resolve(null);
  }
  const url = "https://api.openweathermap.org/data/2.5/weather?lat=" + lat + "&lon=" + lon + "&units=metric&appid=" + OPENWEATHER_KEY;
  return fetch(url)
    .then(function (res) {
      if (!res.ok) return null;
      return res.json();
    })
    .then(function (data) {
      if (!data) return null;
      const windSpeed = Number(data.wind && data.wind.speed);
      const windDeg = Number(data.wind && data.wind.deg);
      const humidity = Number(data.main && data.main.humidity);
      const visibility = Number(data.visibility);
      let precip = null;
      if (data.rain && isNumber(data.rain["1h"])) {
        precip = Number(data.rain["1h"]);
      } else if (data.snow && isNumber(data.snow["1h"])) {
        precip = Number(data.snow["1h"]);
      }
      const desc = data.weather && data.weather[0] && data.weather[0].description ? data.weather[0].description : null;
      return { windSpeed: windSpeed, windDeg: windDeg, humidity: humidity, visibility: visibility, precip: precip, desc: desc };
    });
}

function fetchOWMAQI(lat, lon) {
  if (!OPENWEATHER_KEY) {
    console.warn("OpenWeatherMap key missing");
    return Promise.resolve(null);
  }
  const url = "https://api.openweathermap.org/data/2.5/air_pollution?lat=" + lat + "&lon=" + lon + "&appid=" + OPENWEATHER_KEY;
  return fetch(url)
    .then(function (res) {
      if (!res.ok) return null;
      return res.json();
    })
    .then(function (json) {
      const a = json && json.list && json.list[0] && json.list[0].main ? json.list[0].main.aqi : null;
      if (isNumber(a)) {
        return a;
      }
      return null;
    });
}

function renderDailyCards(daily) {
  dailyContainer.innerHTML = "";
  for (let i = 0; i < daily.time.length; i += 1) {
    const dayName = new Date(daily.time[i]).toLocaleDateString(undefined, { weekday: "short" });
    const iconFile = iconFromWeatherCode(daily.weathercode[i], false);
    const maxText = celsiusToDisplay(daily.temperature_2m_max[i]);
    const minText = celsiusToDisplay(daily.temperature_2m_min[i]);
    const div = document.createElement("div");
    div.className = "day";
    div.innerHTML = "<div>" + dayName + "</div>" + "<img src=\"" + iconFile + "\" alt=\"" + dayName + "\">" + "<div>" + maxText + " / " + minText + "</div>";
    dailyContainer.appendChild(div);
  }
}

function getCanvasLogicalSize() {
  const w = chartCanvas.clientWidth || 1000;
  const h = chartCanvas.clientHeight || 380;
  return { w: w, h: h };
}

function fitCanvasToDPR() {
  const dpr = window.devicePixelRatio || 1;
  const size = getCanvasLogicalSize();
  const needW = Math.round(size.w * dpr);
  const needH = Math.round(size.h * dpr);
  if (chartCanvas.width !== needW || chartCanvas.height !== needH) {
    chartCanvas.width = needW;
    chartCanvas.height = needH;
    const ctx = chartCanvas.getContext("2d");
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.scale(dpr, dpr);
  }
}

function drawChart(timeline, allSeries, colors, hoverIndex) {
  fitCanvasToDPR();
  const ctx = chartCanvas.getContext("2d");
  const size = getCanvasLogicalSize();
  const width = size.w;
  const height = size.h;
  const padding = 48;
  ctx.clearRect(0, 0, width, height);
  const numericValues = [];
  for (const series of allSeries) {
    for (const point of series) {
      const v = point && point.tempC;
      if (isNumber(v)) {
        numericValues.push(celsiusToNumeric(v));
      }
    }
  }
  if (numericValues.length === 0) {
    return;
  }
  numericValues.sort(function (a, b) { return a - b; });
  function quantile(p) {
    const idx = (numericValues.length - 1) * p;
    const lo = Math.floor(idx);
    const hi = Math.ceil(idx);
    const t = idx - lo;
    return numericValues[lo] * (1 - t) + numericValues[hi] * t;
  }
  let minV = quantile(0.02);
  let maxV = quantile(0.98);
  if (minV === maxV) {
    minV -= 0.3;
    maxV += 0.3;
  }
  ctx.strokeStyle = "rgba(255, 255, 255, 0.28)";
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(padding, height - padding);
  ctx.lineTo(width - padding, height - padding);
  ctx.moveTo(padding, height - padding);
  ctx.lineTo(padding, padding);
  ctx.stroke();
  ctx.fillStyle = "rgba(255, 255, 255, 0.78)";
  ctx.font = "12px system-ui, Arial";
  for (let i = 0; i < timeline.length; i += 1) {
    if (i % 3 === 0) {
      const tx = padding + (i / (timeline.length - 1)) * (width - 2 * padding);
      ctx.beginPath();
      ctx.moveTo(tx, height - padding);
      ctx.lineTo(tx, height - padding + 6);
      ctx.stroke();
      const label = formatTick(timeline[i]);
      const textWidth = ctx.measureText(label).width;
      ctx.fillText(label, tx - textWidth / 2, height - padding + 18);
    }
  }
  function pxX(i) {
    return padding + (i / (timeline.length - 1)) * (width - 2 * padding);
  }
  function pxY(val) {
    return height - padding - ((celsiusToNumeric(val) - minV) / (maxV - minV)) * (height - 2 * padding);
  }
  for (let s = 0; s < colors.length; s += 1) {
    const series = allSeries[s];
    ctx.strokeStyle = colors[s];
    ctx.lineWidth = 2;
    ctx.beginPath();
    let started = false;
    for (let k = 0; k < timeline.length; k += 1) {
      const point = series[k];
      if (!point || !isNumber(point.tempC)) {
        started = false;
        continue;
      }
      const x = pxX(k);
      const y = pxY(point.tempC);
      if (!started) {
        ctx.moveTo(x, y);
        started = true;
      } else {
        ctx.lineTo(x, y);
      }
    }
    ctx.stroke();
    for (let j = 0; j < timeline.length; j += 1) {
      const p = series[j];
      if (p && isNumber(p.tempC)) {
        const cx = pxX(j);
        const cy = pxY(p.tempC);
        ctx.beginPath();
        ctx.arc(cx, cy, 2.2, 0, Math.PI * 2);
        ctx.fillStyle = colors[s];
        ctx.fill();
      }
    }
  }
  if (hoverIndex != null) {
    const hx = pxX(hoverIndex);
    ctx.strokeStyle = "rgba(255, 255, 255, 0.35)";
    ctx.beginPath();
    ctx.moveTo(hx, padding);
    ctx.lineTo(hx, height - padding);
    ctx.stroke();
    for (let s = 0; s < colors.length; s += 1) {
      const pp = allSeries[s][hoverIndex];
      if (pp && isNumber(pp.tempC)) {
        const hy = pxY(pp.tempC);
        ctx.beginPath();
        ctx.arc(hx, hy, 4.5, 0, Math.PI * 2);
        ctx.fillStyle = colors[s];
        ctx.fill();
        ctx.beginPath();
        ctx.arc(hx, hy, 8, 0, Math.PI * 2);
        ctx.strokeStyle = colors[s] + "55";
        ctx.lineWidth = 1;
        ctx.stroke();
      }
    }
  }
}

function renderFavorites() {
  favoritesContainer.innerHTML = "";
  for (const item of favorites) {
    const btn = document.createElement("button");
    btn.className = "fav";
    btn.textContent = item.name;
    btn.addEventListener("click", function () {
      loadAll(item.lat, item.lon, item.name);
    });
    favoritesContainer.appendChild(btn);
  }
}

function setLegendOWMVisible(visible) {
  const item = document.getElementById("legend-owm");
  if (!item) return;
  item.style.display = visible ? "inline-flex" : "none";
}

function updateCurrentStats(aqi, owmStats, omFallback) {
  let windSpeed = null;
  let windDeg = null;
  let humidity = null;
  let visibility = null;
  let precip = null;
  if (owmStats && isNumber(owmStats.windSpeed)) {
    windSpeed = owmStats.windSpeed;
  } else if (omFallback && isNumber(omFallback.ws)) {
    windSpeed = omFallback.ws;
  }
  if (owmStats && isNumber(owmStats.windDeg)) {
    windDeg = owmStats.windDeg;
  } else if (omFallback && isNumber(omFallback.wd)) {
    windDeg = omFallback.wd;
  }
  if (owmStats && isNumber(owmStats.humidity)) {
    humidity = owmStats.humidity;
  }
  if (owmStats && isNumber(owmStats.visibility)) {
    visibility = owmStats.visibility;
  }
  if (owmStats && isNumber(owmStats.precip)) {
    precip = owmStats.precip;
  }
  aqiElement.textContent = aqi != null ? String(aqi) : "—";
  windElement.textContent = windSpeed != null ? windSpeed.toFixed(1) + " m/s" : "—";
  windDirElement.textContent = degreesToCompass(windDeg);
  precipElement.textContent = precip != null ? precip.toFixed(1) + " mm" : "—";
  humidityElement.textContent = humidity != null ? Math.round(humidity) + "%" : "—";
  visibilityElement.textContent = visibility != null ? (visibility / 1000).toFixed(1) + " km" : "—";
}

function buildNullSeriesByTimeline(timeline) {
  const result = [];
  for (const t of timeline) {
    result.push({ time: t, tempC: null, desc: null });
  }
  return result;
}

function selectBestHourlyObservation(pointOM, pointOWM, pointVC) {
  if (pointOM && isNumber(pointOM.tempC)) return pointOM;
  if (pointOWM && isNumber(pointOWM.tempC)) return pointOWM;
  if (pointVC && isNumber(pointVC.tempC)) return pointVC;
  return { tempC: null, desc: null };
}

function renderHourlyList(timeline, allSeries) {
  if (!hourlyListContainer) return;
  hourlyListContainer.innerHTML = "";
  for (let i = 0; i < 24 && i < timeline.length; i += 1) {
    const sOM = allSeries[0][i] || {};
    const sVC = allSeries[1][i] || {};
    const sOWM = allSeries[2][i] || {};
    const best = selectBestHourlyObservation(sOM, sOWM, sVC);
    const row = document.createElement("div");
    row.className = "hourly-row";
    const timeCell = document.createElement("div");
    timeCell.className = "hourly-time";
    const hh = String(timeline[i].getHours()).padStart(2, "0") + ":00";
    timeCell.textContent = hh;
    const descCell = document.createElement("div");
    descCell.className = "hourly-desc";
    descCell.textContent = best.desc ? String(best.desc) : "—";
    const tempCell = document.createElement("div");
    tempCell.className = "hourly-temp";
    tempCell.textContent = isNumber(best.tempC) ? celsiusToDisplay(best.tempC) : "—";
    row.appendChild(timeCell);
    row.appendChild(descCell);
    row.appendChild(tempCell);
    hourlyListContainer.appendChild(row);
  }
}

function exportDayCSV() {
  if (!chartModel) {
    return;
  }
  const lines = [];
  lines.push("Time,OM_Temp,OM_Weather,VC_Temp,VC_Weather,OWM_Temp,OWM_Weather");
  for (let i = 0; i < chartModel.timeline.length; i += 1) {
    const time = chartModel.timeline[i];
    const ts = time.getFullYear() + "-" + String(time.getMonth() + 1).padStart(2, "0") + "-" + String(time.getDate()).padStart(2, "0") + " " + String(time.getHours()).padStart(2, "0") + ":00";
    const sOM = chartModel.series[0][i] || {};
    const sVC = chartModel.series[1][i] || {};
    const sOWM = chartModel.series[2][i] || {};
    const omTemp = isNumber(sOM.tempC) ? celsiusToDisplay(sOM.tempC) : "";
    const omDesc = sOM.desc ? String(sOM.desc) : "";
    const vcTemp = isNumber(sVC.tempC) ? celsiusToDisplay(sVC.tempC) : "";
    const vcDesc = sVC.desc ? String(sVC.desc) : "";
    const owmTemp = isNumber(sOWM.tempC) ? celsiusToDisplay(sOWM.tempC) : "";
    const owmDesc = sOWM.desc ? String(sOWM.desc) : "";
    const rowArray = [ts, omTemp, omDesc, vcTemp, vcDesc, owmTemp, owmDesc];
    for (let j = 0; j < rowArray.length; j += 1) {
      const cell = rowArray[j];
      if (cell == null) {
        rowArray[j] = "";
      } else {
        let str = String(cell);
        if (str.includes(",") || str.includes("\"")) {
          str = "\"" + str.replace(/\"/g, "\"\"") + "\"";
        }
        rowArray[j] = str;
      }
    }
    lines.push(rowArray.join(","));
  }
  const csv = lines.join("\n");
  const blob = new Blob(["\uFEFF" + csv], { type: "text/csv" });
  const a = document.createElement("a");
  const city = cityNameElement.textContent || "city";
  const d = new Date(chartModel.timeline[0]);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  a.href = URL.createObjectURL(blob);
  a.download = "day_report_" + city + "_" + y + m + day + ".csv";
  document.body.appendChild(a);
  a.click();
  a.remove();
}

function setLegendVisibilityForOWM(seriesOWM) {
  const visible = Array.isArray(seriesOWM) && seriesOWM.length === 24;
  setLegendOWMVisible(visible);
}

function rebuildChartModelFromCache() {
  if (!cache.hourlyOM) return null;
  const timeline = buildNext24Hours();
  const seriesOM = cache.hourlyOM;
  const seriesVC = Array.isArray(cache.hourlyVC) && cache.hourlyVC.length === 24 ? cache.hourlyVC : buildNullSeriesByTimeline(timeline);
  const seriesOWM = Array.isArray(cache.hourlyOWM) && cache.hourlyOWM.length === 24 ? cache.hourlyOWM : buildNullSeriesByTimeline(timeline);
  setLegendVisibilityForOWM(seriesOWM);
  return {
    timeline: timeline,
    series: [seriesOM, seriesVC, seriesOWM],
    colors: ["#6aa6ff", "#ffb86b", "#ff77c8"]
  };
}

function updateUIFromCache() {
  if (!cache.current || !cache.hourlyOM || !cache.daily) return;
  const night = isNightNow();
  cityNameElement.textContent = lastSelection.name;
  dateTimeElement.textContent = new Date().toLocaleString();
  iconElement.src = iconFromWeatherCode(cache.current.code, night);
  temperatureElement.textContent = celsiusToDisplay(cache.current.tempC);
  descriptionElement.textContent = "Open-Meteo";
  applyThemeForCode(cache.current.code, cache.current.tempC);
  updateCurrentStats(cache.aqi, cache.owmStats, { ws: cache.current.ws, wd: cache.current.wd });
  renderDailyCards(cache.daily);
  chartModel = rebuildChartModelFromCache();
  if (chartModel) {
    drawChart(chartModel.timeline, chartModel.series, chartModel.colors, null);
    renderHourlyList(chartModel.timeline, chartModel.series);
  }
}

function loadAll(lat, lon, name) {
  mustBeCoordinates(lat, lon);
  lastSelection = { lat: lat, lon: lon, name: name };
  const pOM24 = fetchOpenMeteo24h(lat, lon);
  const pVC24 = fetchVisualCrossing24h(lat, lon).catch(function () { console.warn("Visual Crossing fetch error"); return []; });
  const pOWM24 = fetchOpenWeatherMap24h(lat, lon).catch(function () { console.warn("OpenWeatherMap 24h fetch error"); return []; });
  const pDaily = fetchOpenMeteoDaily(lat, lon);
  const pOWMCurrent = fetchOWMCurrent(lat, lon).catch(function () { console.warn("OpenWeatherMap current fetch error"); return null; });
  const pAQI = fetchOWMAQI(lat, lon).catch(function () { console.warn("OpenWeatherMap AQI fetch error"); return null; });
  Promise.all([pOM24, pVC24, pOWM24, pDaily, pOWMCurrent, pAQI]).then(function (all) {
    const om = all[0];
    const vc = all[1];
    const owm = all[2];
    const daily = all[3];
    const currentOWM = all[4];
    const aqi = all[5];
    cache.current = { tempC: om.current.tempC, code: om.current.code, ws: om.current.ws, wd: om.current.wd };
    cache.daily = daily;
    cache.hourlyOM = om.hourly;
    cache.hourlyVC = vc;
    cache.hourlyOWM = owm;
    cache.owmStats = currentOWM;
    cache.aqi = aqi;
    updateUIFromCache();
  });
}

function handlePointerMove(clientX, clientY) {
  if (!chartModel) {
    return;
  }
  const rect = chartCanvas.getBoundingClientRect();
  const x = clientX - rect.left;
  const y = clientY - rect.top;
  const size = getCanvasLogicalSize();
  const width = size.w;
  const height = size.h;
  const padding = 48;
  const n = chartModel.timeline.length;
  if (x < padding || x > width - padding || y < padding || y > height - padding) {
    chartTooltip.style.display = "none";
    drawChart(chartModel.timeline, chartModel.series, chartModel.colors, null);
    return;
  }
  const indexFloat = ((x - padding) / (width - 2 * padding)) * (n - 1);
  const index = Math.max(0, Math.min(n - 1, Math.round(indexFloat)));
  drawChart(chartModel.timeline, chartModel.series, chartModel.colors, index);
  const t = chartModel.timeline[index];
  const sOM = chartModel.series[0][index];
  const sVC = chartModel.series[1][index];
  const sOWM = chartModel.series[2][index];
  const v1 = sOM && isNumber(sOM.tempC) ? celsiusToDisplay(sOM.tempC) : "—";
  const v2 = sVC && isNumber(sVC.tempC) ? celsiusToDisplay(sVC.tempC) : "—";
  const v3 = sOWM && isNumber(sOWM.tempC) ? celsiusToDisplay(sOWM.tempC) : "—";
  const html = "<strong>" + t.toLocaleString([], { month: "2-digit", day: "2-digit", hour: "2-digit" }) + "</strong><br/>" + "<span style=\"color:#6aa6ff\">OM</span> " + v1 + "<br/>" + "<span style=\"color:#ffb86b\">VC</span> " + v2 + "<br/>" + "<span style=\"color:#ff77c8\">OWM</span> " + v3;
  chartTooltip.innerHTML = html;
  chartTooltip.style.left = x + "px";
  chartTooltip.style.top = y + "px";
  chartTooltip.style.display = "block";
}

document.getElementById("search-button").addEventListener("click", function () {
  const q = document.getElementById("city-input").value.trim();
  if (!q) return;
  geocodeCity(q).then(function (loc) {
    if (!loc) {
      alert("City not found.");
      return;
    }
    loadAll(loc.latitude, loc.longitude, loc.name);
  });
});

document.getElementById("gps-button").addEventListener("click", function () {
  if (!navigator.geolocation) return;
  navigator.geolocation.getCurrentPosition(
    function (pos) {
      loadAll(pos.coords.latitude, pos.coords.longitude, "My Location");
    },
    function (err) {
      alert("GPS error: " + err.message);
    }
  );
});

document.getElementById("unit-select").addEventListener("change", function (e) {
  currentUnit = e.target.value;
  updateUIFromCache();
});

document.getElementById("save-button").addEventListener("click", function () {
  if (!lastSelection.name || !isNumber(lastSelection.lat) || !isNumber(lastSelection.lon)) {
    return;
  }
  let exists = false;
  for (const f of favorites) {
    if (f.name === lastSelection.name) {
      exists = true;
      break;
    }
  }
  if (!exists) {
    favorites.push({ name: lastSelection.name, lat: lastSelection.lat, lon: lastSelection.lon });
    localStorage.setItem("favorites", JSON.stringify(favorites));
    renderFavorites();
  }
});

document.getElementById("export-button").addEventListener("click", function () {
  exportDayCSV();
});

chartCanvas.addEventListener("mousemove", function (ev) {
  handlePointerMove(ev.clientX, ev.clientY);
});

chartCanvas.addEventListener("mouseleave", function () {
  chartTooltip.style.display = "none";
  if (chartModel) {
    drawChart(chartModel.timeline, chartModel.series, chartModel.colors, null);
  }
});

chartCanvas.addEventListener("touchstart", function (e) {
  if (!e.touches || !e.touches[0]) return;
  e.preventDefault();
  handlePointerMove(e.touches[0].clientX, e.touches[0].clientY);
}, { passive: false });

chartCanvas.addEventListener("touchmove", function (e) {
  if (!e.touches || !e.touches[0]) return;
  e.preventDefault();
  handlePointerMove(e.touches[0].clientX, e.touches[0].clientY);
}, { passive: false });

chartCanvas.addEventListener("touchend", function () {
  chartTooltip.style.display = "none";
  if (chartModel) {
    drawChart(chartModel.timeline, chartModel.series, chartModel.colors, null);
  }
});

window.addEventListener("resize", function () {
  if (chartModel) {
    drawChart(chartModel.timeline, chartModel.series, chartModel.colors, null);
  }
});

document.addEventListener("DOMContentLoaded", function () {
  loadAll(60.9827, 25.6615, "Lahti");
  renderFavorites();
});
