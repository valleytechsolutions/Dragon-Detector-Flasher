// Reviewed companion releases with a separate package or installer.
// Destinations are fixed; user query strings never supply a redirect URL.
const companion = 'https://valleytech-dragon-detector.pages.dev/';
const extras = Object.freeze([
  {id:'chain_captain', version:'0.14.18', name:'M5Stack Chain Captain C160 · 0.14.18 development · companion installer ↗', url:companion+'?board=chain_captain#install'},
  {id:'waveshare_c5_169', version:'0.14.18', name:'Waveshare C5 LCD 1.69 · 0.14.18 reliability update · companion installer ↗', url:companion+'?board=waveshare_c5_169#install'},
  {id:'guition_185_beta', version:'0.14.18', name:'Guition / Surenoo JC3636W518 · 0.14.18 Beta 1 · unverified · companion installer ↗', url:companion+'?board=guition_185_beta#install'},
  {id:'t5_e1', name:'Waveshare T5-E1 AMOLED 1.75 · 0.1.0 Beta 1 · separate install guide ↗', url:companion+'guides/T5-E1-AMOLED-175.html'},
]);

function usesCompanionBuild(catalog, id, companionVersion) {
  const official = catalog?.boards?.find(board => board.id === id);
  if (!official) return true;
  if (!/^\d+\.\d+\.\d+$/.test(official.version)) return false;
  const version = official.version.split('.').map(Number);
  const custom = companionVersion.split('.').map(Number);
  for (let i=0;i<3;i++) if (version[i] !== custom[i]) return version[i] < custom[i];
  return true;
}

export function companionInstallerRoute(board, catalog) {
  if (board === 'waveshare_206' && usesCompanionBuild(catalog, board, '0.14.18')) return companion+'?board=waveshare_206#install';
  const extra = extras.find(entry => entry.id === board);
  return extra && (!extra.version || usesCompanionBuild(catalog, board, extra.version)) ? extra.url : null;
}

export function installerOptions(catalog) {
  const options = catalog.boards.map(board => {
    const extra = extras.find(entry => entry.id === board.id);
    if (extra && companionInstallerRoute(board.id, catalog)) return {id:extra.id, name:extra.name};
    if (board.id === 'waveshare_216') return {id:board.id, name:board.name+' · Experimental'};
    return {id:board.id, name:board.id === 'waveshare_206' && usesCompanionBuild(catalog, board.id, '0.14.18')
      ? 'Waveshare AMOLED 2.06 · 0.14.18 reliability update · companion installer ↗' : board.name};
  });
  for (const extra of extras) if (!options.some(option => option.id === extra.id)) options.push({id:extra.id, name:extra.name});
  return options;
}
