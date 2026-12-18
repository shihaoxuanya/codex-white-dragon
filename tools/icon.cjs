// Build a multiresolution Windows shortcut icon from the title's vector mark.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const root=path.resolve(__dirname,'..');
const sharp=require(require.resolve('sharp',{paths:[__dirname,path.join(os.homedir(),'.cache/codex-runtimes/codex-primary-runtime/dependencies/node')]}));
const logo=fs.readFileSync(path.join(root,'art/eclipse.svg'),'utf8');
const picture=logo.replace('<defs>',`<defs><radialGradient id="bg"><stop stop-color="#135075"/><stop offset="1" stop-color="#01091f"/></radialGradient></defs>
<circle r="96" fill="url(#bg)" stroke="#ebc785" stroke-width="3"/><defs>`);
(async()=>{
  const sizes=[16,24,32,48,64,128,256];
  const header=Buffer.alloc(6+sizes.length*16);
  header.writeUInt16LE(1,2);header.writeUInt16LE(sizes.length,4);
  let offset=header.length,images=[header];
  for(const [i,s] of sizes.entries()){
    const png=await sharp(Buffer.from(picture),{density:300}).resize(s,s).png().toBuffer();
    const pos=6+16*i;
    header[pos]=header[pos+1]=s%256;header.writeUInt16LE(1,pos+4);header.writeUInt16LE(32,pos+6);
    header.writeUInt32LE(png.length,pos+8);header.writeUInt32LE(offset,pos+12);images.push(png);offset+=png.length;
  }
  fs.writeFileSync(path.join(root,'white-dragon-icon.ico'),Buffer.concat(images));
})();
