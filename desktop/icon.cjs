'use strict';
const fs=require('node:fs');const path=require('node:path');
const source=path.join(__dirname,'../app/src/main/assets/branding');
function iconPng(size=256){if(![16,24,32,48,64,128,256,512,1024].includes(size))throw Error('Unsupported icon size');return fs.readFileSync(path.join(source,size===1024?'mwTasky.png':`icon-${size}.png`));}
if(require.main===module){const output=path.join(__dirname,'generated');fs.mkdirSync(output,{recursive:true});fs.writeFileSync(path.join(output,'icon.png'),iconPng(1024));}
module.exports={iconPng};
