// drizzle-orm lists expo-sqlite as an optional peer. pnpm's peer dedupe was
// resolving it from the mobile app, so apps/api and packages/db installed Expo
// (and @expo/cli's vulnerable cross-spawn, tar, node-forge, ws...). The server
// packages only use drizzle-orm's postgres driver, and the mobile app does not
// use drizzle-orm, so the peer is dropped for every workspace project.
// If the mobile app ever adopts drizzle-orm/expo-sqlite, revisit this hook.
function readPackage(pkg) {
  if (pkg.name === 'drizzle-orm') {
    if (pkg.peerDependencies) delete pkg.peerDependencies['expo-sqlite'];
    if (pkg.peerDependenciesMeta) delete pkg.peerDependenciesMeta['expo-sqlite'];
  }
  return pkg;
}

module.exports = { hooks: { readPackage } };
