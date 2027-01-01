import type { ConfigContext, ExpoConfig } from 'expo/config';
import { withGradleProperties } from 'expo/config-plugins';

// Google's iOS-type OAuth client redirects to the reversed client ID, so that
// scheme has to be registered on both platforms for the sign-in to return.
const googleClientId = process.env.EXPO_PUBLIC_GOOGLE_CLIENT_ID ?? '';
const reversedClientId = googleClientId.split('.').reverse().join('.');

// Code shrinking strips WorkManager's database class and the app then crashes on launch.
function withoutShrinking(config: ExpoConfig): ExpoConfig {
  const key = 'android.enableMinifyInReleaseBuilds';
  return withGradleProperties(config, (c) => {
    c.modResults = c.modResults.filter((i) => !(i.type === 'property' && i.key === key));
    c.modResults.push({ type: 'property', key, value: 'false' });
    return c;
  });
}

const base = ({ config }: ConfigContext): ExpoConfig => ({
  ...(config as ExpoConfig),
  scheme: googleClientId ? ['sofit', reversedClientId] : 'sofit',
  ios: {
    ...config.ios,
    entitlements: {
      'com.apple.developer.usernotifications.time-sensitive': true,
    },
  },
});

export default (ctx: ConfigContext): ExpoConfig => withoutShrinking(base(ctx));
