export type DailyRow = {
  date: string;
  rhr: number | null;
  hrv: number | null;
  hrv_deep: number | null;
  spo2: number | null;
  spo2_low: number | null;
  resp: number | null;
  temp_nightly: number | null;
  temp_baseline: number | null;
  vo2max: number | null;
  cardio_fitness: string | null;
  steps: number | null;
  distance_m: number | null;
  calories: number | null;
  azm_fat: number | null;
  azm_cardio: number | null;
  azm_peak: number | null;
  /** Cirrus's own nightly levels from the band's readings, balanced across sleep stages. */
  night_hrv: number | null;
  night_hr: number | null;
};

export type DailyField = Exclude<keyof DailyRow, 'date'>;

export type SleepStageType = 'AWAKE' | 'LIGHT' | 'DEEP' | 'REM' | 'ASLEEP' | 'RESTLESS';
export type SleepStage = { start: string; end: string; type: SleepStageType };

export type SleepRow = {
  id: string;
  /** Local date the sleep ended (the morning after). */
  date: string;
  start: string;
  end: string;
  is_main: number;
  minutes_asleep: number | null;
  minutes_awake: number | null;
  minutes_in_period: number | null;
  latency: number | null;
  deep: number | null;
  light: number | null;
  rem: number | null;
  awake: number | null;
  stages_json: string | null;
};

export type WorkoutRow = {
  id: string;
  date: string;
  start: string;
  end: string;
  type: string | null;
  name: string | null;
  duration_s: number | null;
  calories: number | null;
  avg_hr: number | null;
  azm: number | null;
  distance_m: number | null;
  zone_light_s: number | null;
  zone_moderate_s: number | null;
  zone_vigorous_s: number | null;
  zone_peak_s: number | null;
  /** 'band', or the app that logged it (e.g. 'Hevy'). */
  source?: string | null;
};

/** What the user or the app adds to a workout, keyed by its start time. */
export type WorkoutNote = { start: string; effort: number | null; strain: number | null; strength: number };

/** Morning rating, 1 (exhausted) to 5 (excellent). 0 means skipped. */
export type CheckIn = { date: string; feel: number };

/** One minute of heart rate; ts is epoch seconds at the start of the minute. */
export type HrMinute = { ts: number; bpm: number; bpm_max: number | null };

export type RecoveryDetails = {
  hrvZ: number | null;
  rhrZ: number | null;
  respZ: number | null;
  tempDev: number | null;
  sleepPerf: number | null;
  baselineDays: number;
  /** Something that can come before feeling ill: warm skin with a strained heart or breathing, or fast breathing alone. */
  caution?: 'warm' | 'breathing' | null;
  /** False when leaving out a single earlier night would change the verdict. */
  steady?: boolean;
};

export type StrainDetails = {
  trimp: number;
  source: 'heart-rate' | 'estimated';
  /** Minutes in %HRmax zones 1–5 (50–60, 60–70, 70–80, 80–90, 90+). */
  zoneMinutes: number[];
  maxHr: number;
  /** Minutes of the day with a heart rate, and how many there could have been. */
  minutes?: number;
  of?: number;
};

export type SleepDetails = {
  asleep: number | null;
  need: number;
  /** Sleep missed lately, or null when too many nights are unknown. */
  debt: number | null;
  efficiency: number | null;
  consistency: number | null;
};

export type ScoreDetails = {
  recovery?: RecoveryDetails;
  strain?: StrainDetails;
  sleep?: SleepDetails;
};

export type ScoreRow = {
  date: string;
  recovery: number | null;
  strain: number | null;
  sleep_perf: number | null;
  sleep_need: number | null;
  details_json: string | null;
};
