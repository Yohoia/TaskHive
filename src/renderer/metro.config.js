// The renderer is its own package inside the taskhive tree; packages/core and packages/types
// live two levels up and are imported relatively, so the workspace root joins the watch folders.
// Bare imports prefer this project's node_modules (listed first) so the root's react/next copies
// do not leak into the Metro graph; hierarchical lookup stays on for nested copies such as
// expo/node_modules/expo-modules-core.
const { getDefaultConfig } = require('expo/metro-config');
const { withNativeWind } = require('nativewind/metro');
const path = require('node:path');

const projectRoot = __dirname;
const workspaceRoot = path.resolve(projectRoot, '../..');

const config = getDefaultConfig(projectRoot);
config.watchFolders = [...(config.watchFolders ?? []), workspaceRoot];
config.resolver.nodeModulesPaths = [
  path.resolve(projectRoot, 'node_modules'),
  ...(config.resolver.nodeModulesPaths ?? []),
];

module.exports = withNativeWind(config, { input: './global.css' });
