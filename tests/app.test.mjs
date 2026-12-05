// Memuat js/data.js + js/app.js apa adanya ke VM Node dengan DOM tiruan,
// lalu menguji fungsi perhitungan murni (kiblat, jarak, jadwal salat, format).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

process.env.TZ = "Asia/Jakarta";

function stub() {
  const fn = function () {
    return proxy;
  };
  const proxy = new Proxy(fn, {
    get: (_, key) => (key === Symbol.toPrimitive ? () => "" : proxy),
    set: () => true,
    apply: () => proxy,
  });
  return proxy;
}

function loadApp() {
  const store = new Map();
  const context = {
    console,
    Intl,
    Date,
    Math,
    URL,
    URLSearchParams,
    setTimeout: () => 0,
    clearTimeout: () => {},
    setInterval: () => 0,
    clearInterval: () => {},
    requestAnimationFrame: () => 0,
    cancelAnimationFrame: () => {},
    fetch: () => Promise.reject(new Error("network disabled in tests")),
    document: stub(),
    navigator: {},
    localStorage: {
      getItem: (k) => store.get(k) ?? null,
      setItem: (k, v) => store.set(k, String(v)),
    },
  };
  context.window = context;
  vm.createContext(context);
  for (const file of ["js/data.js", "js/app.js"]) {
    vm.runInContext(readFileSync(new URL(`../${file}`, import.meta.url), "utf8"), context, {
      filename: file,
    });
  }
  return context;
}

const app = loadApp();
const near = (actual, expected, tol, msg) =>
  assert.ok(Math.abs(actual - expected) <= tol, `${msg}: ${actual} not within ±${tol} of ${expected}`);

test("qibla bearing matches published values for known cities", () => {
  near(app.qiblaBearing(-6.2088, 106.8456), 295.15, 0.3, "Jakarta");
  near(app.qiblaBearing(51.5074, -0.1278), 118.99, 0.3, "London");
  near(app.qiblaBearing(40.7128, -74.006), 58.48, 0.3, "New York");
});

test("qibla bearing is always normalised to [0, 360)", () => {
  for (const [lat, lon] of [[0, 0], [-33.87, 151.21], [64.13, -21.9], [21.4, 39.9]]) {
    const b = app.qiblaBearing(lat, lon);
    assert.ok(b >= 0 && b < 360, `bearing ${b} for ${lat},${lon}`);
  }
});

test("haversine distance is symmetric and matches known distances", () => {
  near(app.haversine(-6.2088, 106.8456, 21.4225, 39.8262), 7920, 30, "Jakarta–Makkah km");
  near(app.haversine(-5.1477, 119.4327, -6.2088, 106.8456), 1400, 10, "Makassar–Jakarta km");
  assert.equal(app.haversine(1, 2, 1, 2), 0);
  near(app.haversine(10, 20, 30, 40), app.haversine(30, 40, 10, 20), 1e-9, "symmetry");
});

test("magnetic declination is close to the World Magnetic Model", () => {
  const date = new Date(Date.UTC(2025, 0, 1));
  near(app.magneticDeclination(-6.2088, 106.8456, date), 0.8, 1.5, "Jakarta");
  near(app.magneticDeclination(40.7128, -74.006, date), -12.6, 1.5, "New York");
});

test("prayer times for Jakarta are ordered and plausible", () => {
  const pt = app.computePrayerTimes(new Date(2026, 2, 15, 12), -6.2088, 106.8456);
  const order = ["fajr", "sunrise", "dhuhr", "asr", "maghrib", "isha"];
  for (let i = 1; i < order.length; i++) {
    assert.ok(pt[order[i - 1]] < pt[order[i]], `${order[i - 1]} before ${order[i]}`);
  }
  near(pt.dhuhr, 12.0, 0.25, "dhuhr (WIB)");
  near(pt.maghrib, 18.1, 0.35, "maghrib (WIB)");
  near(pt.fajr, 4.65, 0.35, "fajr (WIB)");
});

test("hour angle returns NaN when the sun never reaches the angle", () => {
  assert.ok(Number.isNaN(app.hourAngle(18, 23.4, 70)));
});

test("fmtTime pads, rounds and rolls over minutes", () => {
  assert.equal(app.fmtTime(4.5), "04:30");
  assert.equal(app.fmtTime(12.999), "13:00");
  assert.equal(app.fmtTime(23.9999), "00:00");
  assert.equal(app.fmtTime(NaN), "--:--");
});

test("fmtCountdown and fmtDistance format values for display", () => {
  assert.equal(app.fmtCountdown(3725.9), "01:02:05");
  assert.equal(app.fmtCountdown(0), "00:00:00");
  assert.equal(app.fmtDistance(0.4567), "457 m");
  assert.equal(app.fmtDistance(12.345), "12.3 km");
});

test("parseMosqueElements de-duplicates, skips items without coordinates and builds addresses", () => {
  const result = app.parseMosqueElements([
    { id: 1, lat: -5.1, lon: 119.4, tags: { name: " Masjid Raya ", "addr:street": "Jl. A", "addr:city": "Makassar" } },
    { id: 1, lat: -5.1, lon: 119.4, tags: { name: "Duplicate" } },
    { id: 2, center: { lat: -5.2, lon: 119.5 }, tags: {} },
    { id: 3, tags: { name: "No coords" } },
  ]);
  assert.equal(result.length, 2);
  assert.equal(result[0].name, "Masjid Raya");
  assert.equal(result[0].address, "Jl. A, Makassar");
  assert.equal(result[1].name, "Masjid");
  assert.equal(result[1].lat, -5.2);
  assert.equal(result[1].address, "Alamat tidak tersedia");
});

test("Hijri month length is 29 or 30 days and starts on day 1", () => {
  const { start } = app.hijriMonthStart(new Date(2026, 5, 10));
  assert.equal(app.hijriParts(start).day, 1);
  assert.ok([29, 30].includes(app.hijriMonthLength(start)));
});
