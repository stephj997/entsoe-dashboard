// Bidding zones / control areas selectable in the dashboard.
// EIC codes and borders derived from entsoe-py (EnergieID/entsoe-py, mappings.py), curated.
export const AREAS = [
  { key: 'AT', label: 'Austria', group: 'Central', code: '10YAT-APG------L', tz: 'Europe/Vienna', neighbours: ["CH", "CZ", "DE_LU", "HU", "IT_NORD", "SI"] },
  { key: 'BE', label: 'Belgium', group: 'CWE', code: '10YBE----------2', tz: 'Europe/Brussels', neighbours: ["DE_LU", "FR", "GB", "NL"] },
  { key: 'CH', label: 'Switzerland', group: 'Central', code: '10YCH-SWISSGRIDZ', tz: 'Europe/Zurich', neighbours: ["AT", "DE_LU", "FR", "IT_NORD"] },
  { key: 'CZ', label: 'Czechia', group: 'Central', code: '10YCZ-CEPS-----N', tz: 'Europe/Prague', neighbours: ["AT", "DE_LU", "PL", "SK"] },
  { key: 'DE', label: 'Germany (country)', group: 'CWE', code: '10Y1001A1001A83F', tz: 'Europe/Berlin', neighbours: [], flowKey: 'DE_LU', priceZones: ['DE_LU'], note: 'Germany shares the DE-LU bidding zone: prices and cross-border flows shown are those of DE-LU (Luxembourg is about 1% of it). Generation and load are Germany only.' },
  { key: 'LU', label: 'Luxembourg (country)', group: 'CWE', code: '10YLU-CEGEDEL-NQ', tz: 'Europe/Luxembourg', neighbours: ['BE', 'DE_LU', 'FR'], priceZones: ['DE_LU'], note: 'Luxembourg is part of the DE-LU bidding zone: the price shown is the DE-LU price.' },
  { key: 'DE_LU', label: 'Germany–Luxembourg', group: 'CWE', code: '10Y1001A1001A82H', tz: 'Europe/Berlin', neighbours: ["AT", "BE", "CH", "CZ", "DK_1", "DK_2", "FR", "NL", "NO_2", "PL", "SE_4"] },
  { key: 'FR', label: 'France', group: 'CWE', code: '10YFR-RTE------C', tz: 'Europe/Paris', neighbours: ["BE", "CH", "DE_LU", "ES", "GB", "IT_NORD"] },
  { key: 'NL', label: 'Netherlands', group: 'CWE', code: '10YNL----------L', tz: 'Europe/Amsterdam', neighbours: ["BE", "DE_LU", "DK_1", "GB", "NO_2"] },
  { key: 'PL', label: 'Poland', group: 'Central', code: '10YPL-AREA-----S', tz: 'Europe/Warsaw', neighbours: ["CZ", "DE_LU", "LT", "SE_4", "SK", "UA"] },
  { key: 'SK', label: 'Slovakia', group: 'Central', code: '10YSK-SEPS-----K', tz: 'Europe/Bratislava', neighbours: ["CZ", "HU", "PL", "UA"] },
  { key: 'SI', label: 'Slovenia', group: 'Central', code: '10YSI-ELES-----O', tz: 'Europe/Ljubljana', neighbours: ["AT", "HR", "HU", "IT_NORD"] },
  { key: 'HU', label: 'Hungary', group: 'Central', code: '10YHU-MAVIR----U', tz: 'Europe/Budapest', neighbours: ["AT", "HR", "RO", "RS", "SI", "SK", "UA"] },
  { key: 'ES', label: 'Spain', group: 'Iberia', code: '10YES-REE------0', tz: 'Europe/Madrid', neighbours: ["FR", "PT"] },
  { key: 'PT', label: 'Portugal', group: 'Iberia', code: '10YPT-REN------W', tz: 'Europe/Lisbon', neighbours: ["ES"] },
  { key: 'IT', label: 'Italy (country)', group: 'Italy', code: '10YIT-GRTN-----B', tz: 'Europe/Rome', neighbours: ["AT", "CH", "FR", "GR", "ME", "MT", "SI"], priceZones: ['IT_NORD', 'IT_CNOR', 'IT_CSUD', 'IT_SUD', 'IT_CALA', 'IT_SICI', 'IT_SARD'], note: 'Italy has several bidding zones and ENTSO-E publishes no national price (PUN): the price panel shows one line per zone; statistics use IT-North.' },
  { key: 'IT_NORD', label: 'Italy – North', group: 'Italy', code: '10Y1001A1001A73I', tz: 'Europe/Rome', neighbours: ["AT", "CH", "FR", "IT_CNOR", "SI"] },
  { key: 'IT_CNOR', label: 'Italy – Centre-North', group: 'Italy', code: '10Y1001A1001A70O', tz: 'Europe/Rome', neighbours: ["IT_CSUD", "IT_NORD", "IT_SARD"] },
  { key: 'IT_CSUD', label: 'Italy – Centre-South', group: 'Italy', code: '10Y1001A1001A71M', tz: 'Europe/Rome', neighbours: ["IT_CNOR", "IT_SARD", "IT_SUD"] },
  { key: 'IT_SUD', label: 'Italy – South', group: 'Italy', code: '10Y1001A1001A788', tz: 'Europe/Rome', neighbours: ["IT_CALA", "IT_CSUD"] },
  { key: 'IT_CALA', label: 'Italy – Calabria', group: 'Italy', code: '10Y1001C--00096J', tz: 'Europe/Rome', neighbours: ["IT_SICI", "IT_SUD"] },
  { key: 'IT_SICI', label: 'Italy – Sicily', group: 'Italy', code: '10Y1001A1001A75E', tz: 'Europe/Rome', neighbours: ["IT_CALA", "MT"] },
  { key: 'IT_SARD', label: 'Italy – Sardinia', group: 'Italy', code: '10Y1001A1001A74G', tz: 'Europe/Rome', neighbours: ["IT_CNOR", "IT_CSUD"] },
  { key: 'DK', label: 'Denmark (country)', group: 'Nordics', code: '10Y1001A1001A65H', tz: 'Europe/Copenhagen', neighbours: [], members: ['DK_1', 'DK_2'], priceZones: ['DK_1', 'DK_2'], note: 'Denmark = DK1 + DK2 added together; flows count only Denmark\'s external borders; one price line per zone (statistics use DK1).' },
  { key: 'DK_1', label: 'Denmark – DK1', group: 'Nordics', code: '10YDK-1--------W', tz: 'Europe/Copenhagen', neighbours: ["DE_LU", "DK_2", "GB", "NL", "NO_2", "SE_3"] },
  { key: 'DK_2', label: 'Denmark – DK2', group: 'Nordics', code: '10YDK-2--------M', tz: 'Europe/Copenhagen', neighbours: ["DE_LU", "DK_1", "SE_4"] },
  { key: 'FI', label: 'Finland', group: 'Nordics', code: '10YFI-1--------U', tz: 'Europe/Helsinki', neighbours: ["EE", "NO_4", "RU", "SE_1", "SE_3"] },
  { key: 'NO', label: 'Norway (country)', group: 'Nordics', code: '10YNO-0--------C', tz: 'Europe/Oslo', neighbours: [], members: ['NO_1', 'NO_2', 'NO_3', 'NO_4', 'NO_5'], priceZones: ['NO_1', 'NO_2', 'NO_3', 'NO_4', 'NO_5'], note: 'Norway = NO1…NO5 added together; flows count only Norway\'s external borders; one price line per zone (statistics use NO1).' },
  { key: 'NO_1', label: 'Norway – NO1', group: 'Nordics', code: '10YNO-1--------2', tz: 'Europe/Oslo', neighbours: ["NO_2", "NO_3", "NO_5", "SE_3"] },
  { key: 'NO_2', label: 'Norway – NO2', group: 'Nordics', code: '10YNO-2--------T', tz: 'Europe/Oslo', neighbours: ["DE_LU", "DK_1", "GB", "NL", "NO_1", "NO_5"] },
  { key: 'NO_3', label: 'Norway – NO3', group: 'Nordics', code: '10YNO-3--------J', tz: 'Europe/Oslo', neighbours: ["NO_1", "NO_4", "NO_5", "SE_2"] },
  { key: 'NO_4', label: 'Norway – NO4', group: 'Nordics', code: '10YNO-4--------9', tz: 'Europe/Oslo', neighbours: ["FI", "NO_3", "SE_1", "SE_2"] },
  { key: 'NO_5', label: 'Norway – NO5', group: 'Nordics', code: '10Y1001A1001A48H', tz: 'Europe/Oslo', neighbours: ["NO_1", "NO_2", "NO_3"] },
  { key: 'SE', label: 'Sweden (country)', group: 'Nordics', code: '10YSE-1--------K', tz: 'Europe/Stockholm', neighbours: [], members: ['SE_1', 'SE_2', 'SE_3', 'SE_4'], priceZones: ['SE_1', 'SE_2', 'SE_3', 'SE_4'], priceRef: 'SE_3', note: 'Sweden = SE1…SE4 added together; flows count only Sweden\'s external borders; one price line per zone (statistics use SE3).' },
  { key: 'SE_1', label: 'Sweden – SE1', group: 'Nordics', code: '10Y1001A1001A44P', tz: 'Europe/Stockholm', neighbours: ["FI", "NO_4", "SE_2"] },
  { key: 'SE_2', label: 'Sweden – SE2', group: 'Nordics', code: '10Y1001A1001A45N', tz: 'Europe/Stockholm', neighbours: ["NO_3", "NO_4", "SE_1", "SE_3"] },
  { key: 'SE_3', label: 'Sweden – SE3', group: 'Nordics', code: '10Y1001A1001A46L', tz: 'Europe/Stockholm', neighbours: ["DK_1", "FI", "NO_1", "SE_2", "SE_4"] },
  { key: 'SE_4', label: 'Sweden – SE4', group: 'Nordics', code: '10Y1001A1001A47J', tz: 'Europe/Stockholm', neighbours: ["DE_LU", "DK_2", "LT", "PL", "SE_3"] },
  { key: 'EE', label: 'Estonia', group: 'Baltics', code: '10Y1001A1001A39I', tz: 'Europe/Tallinn', neighbours: ["FI", "LV", "RU"] },
  { key: 'LV', label: 'Latvia', group: 'Baltics', code: '10YLV-1001A00074', tz: 'Europe/Riga', neighbours: ["EE", "LT", "RU"] },
  { key: 'LT', label: 'Lithuania', group: 'Baltics', code: '10YLT-1001A0008Q', tz: 'Europe/Vilnius', neighbours: ["BY", "LV", "PL", "RU_KGD", "SE_4"] },
  { key: 'GR', label: 'Greece', group: 'South-East', code: '10YGR-HTSO-----Y', tz: 'Europe/Athens', neighbours: ["AL", "BG", "IT", "MK", "TR"] },
  { key: 'BG', label: 'Bulgaria', group: 'South-East', code: '10YCA-BULGARIA-R', tz: 'Europe/Sofia', neighbours: ["GR", "MK", "RO", "RS", "TR"] },
  { key: 'RO', label: 'Romania', group: 'South-East', code: '10YRO-TEL------P', tz: 'Europe/Bucharest', neighbours: ["BG", "HU", "MD", "RS", "UA"] },
  { key: 'HR', label: 'Croatia', group: 'South-East', code: '10YHR-HEP------M', tz: 'Europe/Zagreb', neighbours: ["BA", "HU", "RS", "SI"] },
  { key: 'RS', label: 'Serbia', group: 'South-East', code: '10YCS-SERBIATSOV', tz: 'Europe/Belgrade', neighbours: ["AL", "BA", "BG", "HR", "HU", "ME", "MK", "RO"] },
  { key: 'BA', label: 'Bosnia and Herzegovina', group: 'South-East', code: '10YBA-JPCC-----D', tz: 'Europe/Sarajevo', neighbours: ["HR", "ME", "RS"] },
  { key: 'ME', label: 'Montenegro', group: 'South-East', code: '10YCS-CG-TSO---S', tz: 'Europe/Podgorica', neighbours: ["AL", "BA", "IT", "RS"] },
  { key: 'MK', label: 'North Macedonia', group: 'South-East', code: '10YMK-MEPSO----8', tz: 'Europe/Skopje', neighbours: ["BG", "GR", "RS"] },
  { key: 'AL', label: 'Albania', group: 'South-East', code: '10YAL-KESH-----5', tz: 'Europe/Tirane', neighbours: ["GR", "ME", "RS"] },
  { key: 'IE_SEM', label: 'Ireland (SEM)', group: 'Islands', code: '10Y1001A1001A59C', tz: 'Europe/Dublin', neighbours: ["GB"] },
  { key: 'IE', label: 'Ireland (country)', group: 'Islands', code: '10YIE-1001A00010', tz: 'Europe/Dublin', neighbours: ['GB', 'NIE'], priceZones: ['IE_SEM'], note: 'Ireland is part of the all-island market (SEM): the price shown is the SEM price.' },
  { key: 'NIE', label: 'Northern Ireland', group: 'Islands', code: '10Y1001A1001A016', tz: 'Europe/London', neighbours: ['GB', 'IE'], priceZones: ['IE_SEM'], note: 'Northern Ireland is part of the all-island market (SEM): the price shown is the SEM price.' },
  { key: 'GB', label: 'Great Britain (data to mid-2021)', group: 'Islands', code: '10YGB----------A', tz: 'Europe/London', neighbours: ["BE", "DK_1", "FR", "IE_SEM", "NL", "NO_2"], note: 'GB stopped publishing to ENTSO-E after Brexit (mid-2021).' },
];

// Areas that only appear as neighbours (flows) but are not selectable.
export const EXTRA_CODES = {
  "RU": "10Y1001A1001A49F",
  "BY": "10Y1001A1001A51S",
  "UA": "10Y1001C--00003F",
  "DE_AT_LU": "10Y1001A1001A63L",
  "RU_KGD": "10Y1001A1001A50U",
  "TR": "10YTR-TEIAS----W",
  "MD": "10Y1001A1001A990",
  "MT": "10Y1001A1001A93C"
};

export const AREA_BY_KEY = Object.fromEntries(AREAS.map(a => [a.key, a]));

export function areaCode(key) {
  if (AREA_BY_KEY[key]) return AREA_BY_KEY[key].code;
  if (EXTRA_CODES[key]) return EXTRA_CODES[key];
  throw new Error('Unknown area ' + key);
}

/** Zone whose price stands for the area in statistics and comparisons. */
export function priceRefOf(key) {
  const a = AREA_BY_KEY[key];
  return a?.priceRef ?? a?.priceZones?.[0] ?? key;
}

export function areaLabel(key) {
  return AREA_BY_KEY[key]?.label ?? key.replace('_', ' ');
}

// DE-LU was split from DE-AT-LU on 1 Oct 2018 (22:00 UTC on 30 Sep).
const DE_SPLIT = Date.UTC(2018, 8, 30, 22);

// Which area code to use for day-ahead prices for a given chunk start.
export function priceAreaKey(key, chunkStartMs) {
  const a = AREA_BY_KEY[key];
  const pk = a?.priceRef ?? a?.priceZones?.[0] ?? a?.priceKey ?? key;
  if ((pk === 'DE_LU' || pk === 'AT') && chunkStartMs < DE_SPLIT) return 'DE_AT_LU';
  return pk;
}
