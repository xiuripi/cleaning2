import { AISPoint } from '../types';

const normalizeColumnName = (key: string) =>
  key.replace(/^\uFEFF/, '').trim().toLowerCase().replace(/[\s-]+/g, '_');

const splitCsvLine = (line: string) => {
  const values: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const char = line[i];

    if (char === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (char === ',' && !inQuotes) {
      values.push(current);
      current = '';
    } else {
      current += char;
    }
  }

  values.push(current);
  return values;
};

const buildRowObject = (headers: string[], values: string[]) => {
  const row: Record<string, string> = {};
  headers.forEach((header, index) => {
    row[header] = (values[index] ?? '').trim();
  });
  return row;
};

const parseDateValue = (value: unknown) => {
  if (value === undefined || value === null || String(value).trim() === '') {
    return undefined;
  }
  const parsed = new Date(String(value));
  if (Number.isNaN(parsed.getTime())) {
    return undefined;
  }
  return parsed;
};

const parseNumberValue = (value: unknown, fallback = 0) => {
  if (value === undefined || value === null || String(value).trim() === '') {
    return fallback;
  }
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
};

const parsePointRow = (rawRow: Record<string, unknown>, rowIndex: number): AISPoint | null => {
  const row: Record<string, unknown> = {};
  for (const key in rawRow) {
    if (Object.prototype.hasOwnProperty.call(rawRow, key)) {
      row[normalizeColumnName(key)] = rawRow[key];
    }
  }

  const mmsi = row.mmsi;
  const timeVal = row.postime ?? row.time ?? row.timestamp ?? row.date;
  const lonVal = row.lon ?? row.longitude ?? row.lng ?? row.x;
  const latVal = row.lat ?? row.latitude ?? row.y;
  const sogVal = row.sog ?? row.speed ?? row.sog_knots ?? row.sog_kts ?? 0;
  const cogVal = row.cog ?? row.course ?? 0;
  const headingVal = row.heading ?? row.hdg ?? 0;

  if (mmsi === undefined || mmsi === null || String(mmsi).trim() === '') return null;
  if (timeVal === undefined || timeVal === null || String(timeVal).trim() === '') return null;
  if (lonVal === undefined || lonVal === null || latVal === undefined || latVal === null) return null;

  const postime = parseDateValue(timeVal);
  const lon = parseNumberValue(lonVal, Number.NaN);
  const lat = parseNumberValue(latVal, Number.NaN);

  if (!postime || !Number.isFinite(lon) || !Number.isFinite(lat)) {
    return null;
  }

  return {
    mmsi: String(mmsi).trim(),
    postime,
    lon,
    lat,
    sog: parseNumberValue(sogVal, 0),
    cog: parseNumberValue(cogVal, 0),
    heading: parseNumberValue(headingVal, 0),
    originalIndex: rowIndex,
  };
};

export async function loadVoyagePointsFromCsv(
  file: File,
  options: {
    mmsi: string | number;
    startTime?: Date;
    endTime?: Date;
  },
) {
  const reader = file.stream().getReader();
  const decoder = new TextDecoder('utf-8');
  const points: AISPoint[] = [];
  const targetMmsi = String(options.mmsi);
  const startMs = options.startTime?.getTime();
  const endMs = options.endTime?.getTime();

  let headers: string[] | null = null;
  let buffer = '';
  let rowIndex = 0;

  const processLine = (rawLine: string) => {
    if (!rawLine.trim()) return;

    if (!headers) {
      headers = splitCsvLine(rawLine).map(normalizeColumnName);
      return;
    }

    const parsed = parsePointRow(buildRowObject(headers, splitCsvLine(rawLine)), rowIndex);
    rowIndex++;

    if (!parsed) return;
    if (String(parsed.mmsi) !== targetMmsi) return;

    const time = parsed.postime.getTime();
    if (startMs !== undefined && time < startMs) return;
    if (endMs !== undefined && time > endMs) return;

    points.push(parsed);
  };

  while (true) {
    const { value, done } = await reader.read();
    buffer += decoder.decode(value ?? new Uint8Array(), { stream: !done });

    const lines = buffer.split(/\r?\n/);
    buffer = done ? '' : (lines.pop() ?? '');

    for (const line of lines) {
      processLine(line);
    }

    if (done) {
      break;
    }
  }

  if (buffer.trim()) {
    processLine(buffer);
  }

  await reader.cancel().catch(() => {});

  return points.sort((a, b) => a.postime.getTime() - b.postime.getTime());
}
