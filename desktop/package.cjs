'use strict';
const {resolve} = require('node:path');
const platform = process.argv[2];
const arch = process.argv[3] || 'x64';
if (!(platform === 'darwin' && ['arm64','x64'].includes(arch)) &&
    !(['linux','win32'].includes(platform) && arch === 'x64')) {
  throw Error('Specify linux, win32, darwin arm64, or darwin x64.');
}
if (platform === 'darwin' && process.platform !== 'darwin') {
  throw Error('Build the macOS preview on macOS so it can be signed.');
}
(async()=>{
  const {packager}=await import('@electron/packager');
  const appPackage = require('./package.json');
  const mac = platform === 'darwin';
  const paths=await packager({
    dir:__dirname, name:'Lanowatch', platform, arch,
    ...(platform==='win32' ? {executableName:'Afterglow'} : {}),
    electronVersion:appPackage.devDependencies.electron, out:resolve(__dirname,'out'),
    overwrite:true, asar:true, prune:true,
    icon: platform==='win32' ? resolve(__dirname,'shell','mark.ico')
      : mac ? resolve(__dirname,'shell','mark.icns') : undefined,
    ...(mac ? {
      appBundleId: 'io.github.kavianpcx.afterglow-watch',
      appCategoryType: 'public.app-category.entertainment',
      usageDescription: {LocalNetwork:'Lanowatch connects to the movie-night server address you provide.'},
      osxSign: {
        identity:'-', identityValidation:false, preAutoEntitlements:false,
        hardenedRuntime:false, timestamp:'none', continueOnError:false
      }
    } : {}),
    ignore:[/^\/out(?:\/|$)/, /^\/(?:package|smoke|origin\.test)\.cjs$/]
  });
  for (const path of paths) console.log('Packaged '+path);
})().catch(err=>{console.error(err);process.exitCode=1;});
