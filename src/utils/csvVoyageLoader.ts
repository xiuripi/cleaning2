import { AISPoint } from '../types';
import { parseFlexibleDate } from './dateParsing';

const HEADER_SCAN_ROWS = 12;
const REQUIRED_HEADERS = ['mmsi', 'postime', 'lon', 'lat'];
const POINT_COLUMN_ALIASES: Record<string, string[]> = {
  mmsi: ['mmsi'],
  postime: ['postime', 'time', 'timestamp', 'date', 'datetime'],
  lon: ['lon', 'longitude', 'lng', 'x'],
  lat: ['lat', 'latitude', 'y'],
  rid: ['rid', 'row_id', 'record_id', 'point_id', 'data_id', 'id'],
  sog: ['sog', 'speed', 'sog_knots', 'sog_kts'],
  cog: ['cog', 'course'],
  heading: ['heading', 'hdg'],
};

type CsvFileRuntime = {
  encodingPromise: Promise<string>;
  pointsByMmsi: Map<string, Promise<AISPoint[]>>;
};

const fileRuntimeCache = new Map<string, CsvFileRuntime>();

const buildFileCacheKey = (file: File) => `${file.name}:${file.size}:${file.lastModified}`;

const normalizeColumnName = (key: string) =>
  key.replace(/^\uFEFF/, '').trim().toLowerCase().replace(/[\s-]+/g, '_');

const getCanonicalHeader = (key: string) => {
  const normalized = normalizeColumnName(key);

  for (const [canonical, aliases] of Object.entries(POINT_COLUMN_ALIASES)) {
    if (aliases.includes(normalized)) {
      return canonical;
    }
  }

  return normalized;
};

const detectHeaderRowIndex = (rows: string[][]) => {
  let bestIndex = -1;
  let bestScore = -1;

  rows.slice(0, HEADER_SCAN_ROWS).forEach((row, index) => {
    const uniqueHeaders = new Set(row.map((cell) => getCanonicalHeader(cell)));
    const requiredMatches = REQUIRED_HEADERS.filter((header) => uniqueHeaders.has(header)).length;
    const score = uniqueHeaders.size + requiredMatches * 4;

    if (requiredMatches >= 3 && score > bestScore) {
      bestScore = score;
      bestIndex = index;
    }
  });

  return bestIndex;
};

const buildCanonicalHeaders = (row: string[]) =>
  row.map((cell, index) => getCanonicalHeader(cell) || `col_${index}`);

const decodeCsvSample = (sample: Uint8Array, encoding: string) => {
  try {
    return new TextDecoder(encoding).decode(sample);
  } catch {
    return '';
  }
};

const countReplacementCharacters = (text: string) => (text.match(/\uFFFD/g) ?? []).length;

const detectCsvEncoding = async (file: File) => {
  const sampleBuffer = await file.slice(0, Math.min(file.size, 64 * 1024)).arrayBuffer();
  const sample = new Uint8Array(sampleBuffer);
  const utf8Text = decodeCsvSample(sample, 'utf-8');
  const gbText = decodeCsvSample(sample, 'gb18030');

  return countReplacementCharacters(gbText) < countReplacementCharacters(utf8Text)
    ? 'gb18030'
    : 'utf-8';
};

const splitCsvLine = (line: string) => {
  const values: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const char = line[i];

    if (char === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i += 1;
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

const parseNumberValue = (value: unknown, fallback = 0) => {
  if (value === undefined || value === null || String(value).trim() === '') {
    return fallback;
  }
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
};

const lowerBoundByTime = (points: AISPoint[], targetMs: number) => {
  let left = 0;
  let right = points.length;

  while (left < right) {
    const mid = (left + right) >> 1;
    if (points[mid].postime.getTime() < targetMs) {
      left = mid + 1;
    } else {
      right = mid;
    }
  }

  return left;
};

const upperBoundByTime = (points: AISPoint[], targetMs: number) => {
  let left = 0;
  let right = points.length;

  while (left < right) {
    const mid = (left + right) >> 1;
    if (points[mid].postime.getTime() <= targetMs) {
      left = mid + 1;
    } else {
      right = mid;
    }
  }

  return left;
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
  const ridVal = row.rid ?? row.row_id ?? row.record_id ?? row.point_id ?? row.data_id ?? row.id;
  const sogVal = row.sog ?? row.speed ?? row.sog_knots ?? row.sog_kts ?? 0;
  const cogVal = row.cog ?? row.course ?? 0;
  const headingVal = row.heading ?? row.hdg ?? 0;

  if (mmsi === undefined || mmsi === null || String(mmsi).trim() === '') return null;
  if (timeVal === undefined || timeVal === null || String(timeVal).trim() === '') return null;
  if (lonVal === undefined || lonVal === null || latVal === undefined || latVal === null) return null;

  const postime = parseFlexibleDate(timeVal);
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
    rid: ridVal === undefined || ridVal === null || String(ridVal).trim() === '' ? undefined : String(ridVal).trim(),
    sog: parseNumberValue(sogVal, 0),
    cog: parseNumberValue(cogVal, 0),
    heading: parseNumberValue(headingVal, 0),
    originalIndex: rowIndex,
  };
};

const getFileRuntime = (file: File) => {
  const cacheKey = buildFileCacheKey(file);
  const cached = fileRuntimeCache.get(cacheKey);
  if (cached) {
    return cached;
  }

  const runtime: CsvFileRuntime = {
    encodingPromise: detectCsvEncoding(file),
    pointsByMmsi: new Map<string, Promise<AISPoint[]>>(),
  };

  fileRuntimeCache.set(cacheKey, runtime);
  return runtime;
};

async function scanPointsForMmsi(file: File, encoding: string, targetMmsi: string) {
  const reader = file.stream().getReader();
  const decoder = new TextDecoder(encoding);
  const points: AISPoint[] = [];
  let headers: string[] | null = null;
  const headerCandidates: string[][] = [];
  let buffer = '';
  let rowIndex = 0;

  const processValues = (values: string[]) => {
    if (!values.some((value) => value.trim() !== '')) {
      return;
    }

    if (!headers) {
      headerCandidates.push(values);
      if (headerCandidates.length >= HEADER_SCAN_ROWS) {
        const headerRowIndex = detectHeaderRowIndex(headerCandidates);
        if (headerRowIndex !== -1) {
          headers = buildCanonicalHeaders(headerCandidates[headerRowIndex]);
          for (let i = headerRowIndex + 1; i < headerCandidates.length; i++) {
            processValues(headerCandidates[i]);
          }
          headerCandidates.length = 0;
        }
      }
      return;
    }

    const parsed = parsePointRow(buildRowObject(headers, values), rowIndex);
    rowIndex += 1;

    if (!parsed) {
      return;
    }

    if (String(parsed.mmsi) !== targetMmsi) {
      return;
    }

    points.push(parsed);
  };

  while (true) {
    const { value, done } = await reader.read();
    buffer += decoder.decode(value ?? new Uint8Array(), { stream: !done });

    const lines = buffer.split(/\r?\n/);
    buffer = done ? '' : (lines.pop() ?? '');

    for (const line of lines) {
      processValues(splitCsvLine(line));
    }

    if (done) {
      break;
    }
  }

  if (buffer.trim()) {
    processValues(splitCsvLine(buffer));
  }

  if (!headers) {
    const headerRowIndex = detectHeaderRowIndex(headerCandidates);
    if (headerRowIndex !== -1) {
      headers = buildCanonicalHeaders(headerCandidates[headerRowIndex]);
      for (let i = headerRowIndex + 1; i < headerCandidates.length; i++) {
        processValues(headerCandidates[i]);
      }
    }
  }

  await reader.cancel().catch(() => {});

  return points.sort(
    (a, b) => a.postime.getTime() - b.postime.getTime() || (a.originalIndex ?? 0) - (b.originalIndex ?? 0),
  );
}

async function getParsedMmsiPoints(file: File, targetMmsi: string) {
  const runtime = getFileRuntime(file);
  const cached = runtime.pointsByMmsi.get(targetMmsi);
  if (cached) {
    return cached;
  }

  const buildPromise = (async () => {
    const encoding = await runtime.encodingPromise;
    return scanPointsForMmsi(file, encoding, targetMmsi);
  })();

  runtime.pointsByMmsi.set(targetMmsi, buildPromise);

  try {
    return await buildPromise;
  } catch (error) {
    runtime.pointsByMmsi.delete(targetMmsi);
    throw error;
  }
}

export async function loadVoyagePointsFromCsv(
  file: File,
  options: {
    mmsi: string | number;
    startTime?: Date;
    endTime?: Date;
  },
) {
  const targetPoints = await getParsedMmsiPoints(file, String(options.mmsi));
  if (targetPoints.length === 0) {
    return [];
  }

  const startMs = options.startTime?.getTime();
  const endMs = options.endTime?.getTime();
  const startIndex = startMs !== undefined ? lowerBoundByTime(targetPoints, startMs) : 0;
  const endIndex = endMs !== undefined ? upperBoundByTime(targetPoints, endMs) : targetPoints.length;

  if (startIndex >= endIndex) {
    return [];
  }

  return targetPoints.slice(startIndex, endIndex);
}
