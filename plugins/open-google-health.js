const { withAndroidManifest } = require('expo/config-plugins');

/** Android hides other apps unless they are named here, and a hidden app can't be opened. */
module.exports = (config) =>
  withAndroidManifest(config, (c) => {
    const m = c.modResults.manifest;
    m.queries ??= [{}];
    const named = (m.queries[0].package ??= []);
    if (!named.some((p) => p.$['android:name'] === 'com.fitbit.FitbitMobile')) named.push({ $: { 'android:name': 'com.fitbit.FitbitMobile' } });
    return c;
  });
