const { withAppBuildGradle } = require('expo/config-plugins');

/**
 * Signs the release with a key of its own when the build is given one (CIRRUS_KEYSTORE, a file, and
 * CIRRUS_KEYSTORE_PASSWORD). Without it Android's test key is used, and that key is public: anyone could build an app
 * that the phone accepts as an update to this one.
 */
module.exports = (config) =>
  withAppBuildGradle(config, (c) => {
    const own = `        release {
            storeFile(file(System.getenv('CIRRUS_KEYSTORE') ?: 'debug.keystore'))
            storePassword((System.getenv('CIRRUS_KEYSTORE_PASSWORD') ?: 'android').toString())
            keyAlias((System.getenv('CIRRUS_KEYSTORE') ? 'cirrus' : 'androiddebugkey').toString())
            keyPassword((System.getenv('CIRRUS_KEYSTORE_PASSWORD') ?: 'android').toString())
        }
`;
    let g = c.modResults.contents;
    if (!g.includes('CIRRUS_KEYSTORE')) {
      const before = g;
      g = g.replace(/(signingConfigs \{\n)/, `$1${own}`).replace(/(buildTypes \{[\s\S]*?release \{[\s\S]*?signingConfig signingConfigs\.)debug/, '$1release');
      if (g === before || !/signingConfig signingConfigs\.release/.test(g)) throw new Error('release-signing: build.gradle has changed shape');
      c.modResults.contents = g;
    }
    return c;
  });
