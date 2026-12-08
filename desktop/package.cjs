'use strict';
const {resolve} = require('node:path');
const platform = process.argv[2];
if (!['linux','win32'].includes(platform)) throw Error('Specify linux or win32.');
(async()=>{
  const {packager}=await import('@electron/packager');
  const appPackage = require('./package.json');
  const paths=await packager({
    dir:__dirname, name:'Afterglow', platform, arch:'x64',
    electronVersion:appPackage.devDependencies.electron, out:resolve(__dirname,'out'),
    overwrite:true, asar:true, prune:true,
    icon:platform==='win32' ? resolve(__dirname,'shell','mark.ico') : undefined,
    ignore:[/^\/out(?:\/|$)/, /^\/(?:package|smoke|origin\.test)\.cjs$/]
  });
  for (const path of paths) console.log('Packaged '+path);
})().catch(err=>{console.error(err);process.exitCode=1;});
