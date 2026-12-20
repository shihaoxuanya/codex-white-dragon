// Convert the transparent portrait into a multiresolution Windows icon.
'use strict';
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const root=path.resolve(__dirname,'..');
const sharp=require(require.resolve('sharp',{paths:[__dirname,path.join(os.homedir(),'.cache/codex-runtimes/codex-primary-runtime/dependencies/node')]}));
const portrait=sharp(path.join(root,'art/eclipse-portrait.png'));
(async()=>{
  const {width,height,hasAlpha}=await portrait.metadata();
  if(!hasAlpha||width!==height||width<256)throw new Error('Expected a square RGBA portrait at least 256px wide.');
  // Include the actual 48px desktop icon at 125%, 150%, 175% and 200% DPI.
  const sizes=[16,20,24,28,32,36,40,48,56,60,64,72,80,84,96,112,128,144,160,192,256];
  const header=Buffer.alloc(6+sizes.length*16);
  header.writeUInt16LE(1,2);header.writeUInt16LE(sizes.length,4);
  let offset=header.length,images=[header];
  for(const [i,s] of sizes.entries()){
    // Sample every size from the original. Keep the translucent hair edges.
    const png=await portrait.clone().resize(s,s,{kernel:'lanczos3'}).png().toBuffer();
    const pos=6+16*i;
    header[pos]=header[pos+1]=s%256;header.writeUInt16LE(1,pos+4);header.writeUInt16LE(32,pos+6);
    header.writeUInt32LE(png.length,pos+8);header.writeUInt32LE(offset,pos+12);images.push(png);offset+=png.length;
  }
  fs.writeFileSync(path.join(root,'white-dragon-icon.ico'),Buffer.concat(images));
  console.log('Built white-dragon-icon.ico ('+sizes.length+' sizes)');
})().catch(error=>{console.error(error);process.exitCode=1});
