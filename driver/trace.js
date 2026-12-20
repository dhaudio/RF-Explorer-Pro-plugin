// Screen pixels -> trace in dBm.

import { IGNORE_LAST_COLUMNS, MIN_COVERAGE, TRACES, columnsOf } from './layout.js';

export class TraceNotFound extends Error {}

/**
 * One amplitude per plot column, in dBm. axes.plot is the plot rectangle the
 * axes were read from (driver/axes.js).
 *
 * In each column, the trace pixels are those of the trace's colour
 * (layout.js TRACES). `peak` takes the highest of them: the Pro draws a
 * connected line, so a column also holds part of the segment to its
 * neighbour, and the peak never reads low (on noise it reads a little high).
 * `center` takes the middle of them, closer to the Pro's own single-point
 * markers on noise. A filled trace (one that runs down to the bottom of the
 * plot) is always read at its top. Columns with no trace pixel (under a
 * marker line) are interpolated.
 *
 * color: 'yellow', 'green', or 'auto' (yellow when it is on the screen,
 * otherwise green). Returns { amps, color }.
 */
export function readTrace(frame, axes, { detector = 'peak', color = 'auto' } = {}) {
  const PLOT = axes.plot;
  const COLUMNS = columnsOf(PLOT);
  const rows = PLOT.bottom - PLOT.top + 1;
  const names = color === 'auto' ? Object.keys(TRACES) : [color in TRACES ? color : 'yellow'];
  const tests = names.map((n) => TRACES[n]);
  const per = names.map(() => ({ row: new Float64Array(COLUMNS).fill(NaN), found: 0 }));
  const { width, data } = frame;
  const first = new Int32Array(names.length);
  const last = new Int32Array(names.length);
  const sum = new Float64Array(names.length);
  const count = new Int32Array(names.length);
  for (let c = 0; c < COLUMNS - IGNORE_LAST_COLUMNS; c += 1) {
    const x = PLOT.left + c;
    first.fill(-1);
    sum.fill(0);
    count.fill(0);
    for (let r = 0; r < rows; r += 1) {
      const i = ((PLOT.top + r) * width + x) * 4;
      const R = data[i + 2];
      const G = data[i + 1];
      const B = data[i];
      for (let k = 0; k < tests.length; k += 1) {
        if (!tests[k](R, G, B)) continue;
        if (first[k] < 0) first[k] = r;
        last[k] = r;
        sum[k] += r;
        count[k] += 1;
      }
    }
    for (let k = 0; k < tests.length; k += 1) {
      const n = count[k];
      if (n === 0) continue;
      const filled = last[k] >= rows - 4 && n >= 0.5 * (rows - first[k]);
      per[k].row[c] = detector === 'center' && !filled ? sum[k] / n : first[k];
      per[k].found += 1;
    }
  }
  const pick = per.findIndex((p) => p.found >= MIN_COVERAGE * COLUMNS);
  if (pick < 0) {
    const seen = names.map((n, k) => `${n} ${Math.round((100 * per[k].found) / COLUMNS)}%`).join(', ');
    throw new TraceNotFound(`the trace is visible in only ${seen.replace(/^yellow /, '')} of the plot`);
  }
  const row = per[pick].row;
  interpolateGaps(row);
  const span = axes.topDbm - axes.bottomDbm;
  const amps = new Array(COLUMNS);
  for (let c = 0; c < COLUMNS; c += 1) amps[c] = axes.topDbm - (row[c] / (rows - 1)) * span;
  return { amps, color: names[pick] };
}

/** readTrace's amplitudes alone. */
export function extractTrace(frame, axes, options) {
  return readTrace(frame, axes, options).amps;
}

function interpolateGaps(v) {
  const n = v.length;
  let prev = -1;
  for (let i = 0; i < n; i += 1) {
    if (Number.isNaN(v[i])) continue;
    if (prev < 0) for (let k = 0; k < i; k += 1) v[k] = v[i];
    else for (let k = prev + 1; k < i; k += 1) v[k] = v[prev] + ((v[i] - v[prev]) * (k - prev)) / (i - prev);
    prev = i;
  }
  for (let k = prev + 1; k < n; k += 1) v[k] = v[prev];
}

/** Keep `points` values, each the maximum of its share of columns: fewer
 *  points never hide a signal, and more points are never invented. */
export function resamplePeak(amps, points) {
  const n = amps.length;
  if (points >= n) return amps.slice();
  const out = new Array(points);
  for (let k = 0; k < points; k += 1) {
    const a = Math.round((k * n) / points);
    const b = Math.max(Math.round(((k + 1) * n) / points), a + 1);
    let m = -Infinity;
    for (let i = a; i < b; i += 1) if (amps[i] > m) m = amps[i];
    out[k] = m;
  }
  return out;
}

/** Frequency of plot column c. */
export function columnHz(axes, c) {
  return axes.startHz + (c * (axes.stopHz - axes.startHz)) / (columnsOf(axes.plot) - 1);
}
