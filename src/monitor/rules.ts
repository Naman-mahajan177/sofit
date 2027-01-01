import type { PairedDevice } from '@/api/googleHealth';
import type { DailyRow } from '@/db/types';
import { baselineOf, round, stdDev } from '@/lib/stats';
import { temperatureShift } from '@/scores/temperature';
import type { AlertSettings } from '@/store/settings';

/** Nights before anything is called unusual. */
const MIN_NIGHTS = 7;

export type Alert = { key: string; kind: string; title: string; body: string };

/**
 * Checks the latest days against the personal 30-day baseline.
 * `days` is ascending by date and should cover at least the last ~32 days.
 */
export function evaluateRules(
  days: DailyRow[],
  device: PairedDevice | null,
  s: AlertSettings,
  now = Date.now(),
): Alert[] {
  const alerts: Alert[] = [];
  const latest = days[days.length - 1];
  const history = days.slice(0, -1).slice(-30);

  if (latest) {
    const d = latest.date;
    const usual = (values: (number | null)[]) => baselineOf(values, MIN_NIGHTS)?.avg ?? null;
    // The night before is judged too, so it can't be part of what it is judged against.
    const rhrBase = usual(history.slice(0, -1).map((h) => h.rhr));
    const prev = days[days.length - 2];
    if (
      rhrBase != null &&
      latest.rhr != null &&
      prev?.rhr != null &&
      latest.rhr >= rhrBase + s.rhrRiseBpm &&
      prev.rhr >= rhrBase + s.rhrRiseBpm
    ) {
      alerts.push({
        key: `rhr:${d}`,
        kind: 'rhr',
        title: 'Resting heart rate is elevated',
        body: `${Math.round(latest.rhr)} bpm, two days running vs your ${Math.round(rhrBase)} bpm baseline. Could be illness, stress, alcohol or overtraining. Take it easy today.`,
      });
    }

    const hrvHist = history.map((h) => h.hrv);
    const hrvMean = usual(hrvHist);
    // Anyone's HRV moves by a tenth from night to night.
    const hrvSd = hrvMean == null ? null : Math.max(stdDev(hrvHist) ?? 0, hrvMean * 0.1);
    if (hrvMean != null && hrvSd != null && latest.hrv != null && latest.hrv < hrvMean - s.hrvDropSd * hrvSd) {
      alerts.push({
        key: `hrv:${d}`,
        kind: 'hrv',
        title: 'HRV dropped well below baseline',
        body: `${Math.round(latest.hrv)} ms vs your ${Math.round(hrvMean)} ms average. Your body is under more strain than usual.`,
      });
    }

    if (latest.spo2 != null && latest.spo2 < s.spo2Min) {
      alerts.push({
        key: `spo2:${d}`,
        kind: 'spo2',
        title: 'Low overnight blood oxygen',
        body: `Average SpO₂ was ${round(latest.spo2, 1)}%. One low night is often a fit issue; if it repeats, talk to a doctor.`,
      });
    }

    const respBase = usual(history.map((h) => h.resp));
    if (respBase != null && latest.resp != null && latest.resp >= respBase + s.respRise) {
      alerts.push({
        key: `resp:${d}`,
        kind: 'resp',
        title: 'Breathing rate is up',
        body: `${round(latest.resp, 1)} breaths/min vs ${round(respBase, 1)} normally. This often shows up before you feel sick.`,
      });
    }

    // On its own this is usually the room. Together with a faster heart or breathing it can be an illness.
    const warmer = temperatureShift(latest.temp_nightly, history.map((h) => h.temp_nightly));
    const faster = rhrBase != null && latest.rhr != null && latest.rhr >= rhrBase + 3;
    const breathing = respBase != null && latest.resp != null && latest.resp >= respBase + 1;
    if (warmer != null && warmer >= s.tempDevC && (faster || breathing)) {
      alerts.push({
        key: `temp:${d}`,
        kind: 'temp',
        title: `Skin temperature and ${faster ? 'resting heart rate' : 'breathing rate'} are both up`,
        body: `Skin was ${round(warmer, 1)}°C warmer than your last week. The two together can come before feeling ill. Take it easy today.`,
      });
    }
  }

  if (device?.batteryLevel != null && device.batteryLevel <= s.batteryMin) {
    const day = new Date(now).toISOString().slice(0, 10);
    alerts.push({
      key: `battery:${day}`,
      kind: 'battery',
      title: 'Fitbit Air battery low',
      body: `${device.batteryLevel}% left. Charge it so tonight's sleep is tracked.`,
    });
  }

  if (device?.lastSyncTime) {
    const hours = (now - new Date(device.lastSyncTime).getTime()) / 3_600_000;
    if (hours >= s.noSyncHours) {
      alerts.push({
        key: `nosync:${device.lastSyncTime}`,
        kind: 'sync',
        title: "Your band hasn't synced",
        body: `Last sync was ${Math.round(hours)} hours ago. Open the Google Health app to push data from the band.`,
      });
    }
  }

  return alerts;
}
