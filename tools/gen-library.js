// Generates public/library.json (sample catalog; ids are sanitized slugs). Run: node tools/gen-library.js
const fs = require('fs');
const slug = s => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const out = [];
const add = (name, element, category, extra = {}) => out.push({ id: slug(name + (extra.half ? '-' + extra.half : '')), name, element, category, level: 1, gold: 0, ...extra });
const L = (cat, el, names) => names.split(',').forEach(n => add(n.trim(), el, cat));
L('skylander','magic','Spyro,Pop Fizz,Gill Grunt Jr,Voodood,Sprocket,Double Trouble');
L('skylander','tech','Drobot,Trigger Happy,Boomer,Zook');
L('skylander','water','Gill Grunt,Slam Bam,Zap,Wash Buckler Jr');
L('skylander','fire','Ignitor,Flameslinger,Eruptor,Hot Dog');
L('skylander','earth','Prism Break,Terrafin,Bash,Dino-Rang');
L('skylander','air','Whirlwind,Sonic Boom,Warnado,Jet-Vac');
L('skylander','life','Stealth Elf,Camo,Stump Smash,Zoo Lou');
L('skylander','undead','Cynder,Ghost Roaster,Chop Chop,Hex');
L('skylander','light','Sunburn,Lightning Rod,Chill,Wham-Shell');
L('skylander','dark','Nightshade');
L('giant','tech','Bouncer,Crusher'); L('giant','fire','Eye-Brawl,Hot Head'); L('giant','earth','Thumpback,Tree Rex');
L('giant','life','Swarm,Shroomboom'); L('giant','water','Thumpling,Ninjini'); L('giant','air','Sky Boom,Aero Fury');
L('trapmaster','fire','Blast Zone,Wildfire'); L('trapmaster','water','Gusto,Snap Shot'); L('trapmaster','undead','Short Cut,Dark Spyro');
L('trapmaster','earth','Wallop,Fist Bump'); L('trapmaster','magic','Food Fight,Knight Mare'); L('trapmaster','light','Fryno,Lob-Star');
L('sensei','magic','Master Eon'); L('skylander','earth','Rocky Roll'); // ref: Rocky Roll is a Core, not a Sensei
L('supercharger','air','Nitro Freeze Lock,Sky Slicer'); L('supercharger','fire','Hot Streak,Burn-Cycle'); L('supercharger','water','Splatter Splasher,Shark Tank');
L('supercharger','tech','Spitfire,Scrap Smasher'); L('supercharger','earth','Stink Bomb,Dive-Clops'); L('supercharger','magic','Barbella,Smoulder');
// Swap Force: each has Top and Bottom half
[['Wash Buckler','water'],['Blast Zone SF','fire'],['Free Ranger','tech'],['Rattle Shake','earth'],['Night Shift','undead'],['Freeze Blade','water'],['Stink Bomb SF','life'],['Doom Stone','earth'],['Hoot Loop','magic'],['Grim Creeper','undead'],['Trap Shadow','dark'],['Fire Kraken','fire'],['Spy Rise','light'],['Rubble Rouser','earth'],['Boom Jet','air'],['Scorp','life']]
  .forEach(([n, el]) => { add(n, el, 'swapforce', { half: 'top' }); add(n, el, 'swapforce', { half: 'bottom' }); });
L('vehicle','tech','Hot Streak (Vehicle),Sky Slicer (Vehicle),Splatter Splasher (Vehicle),Dive Bomber,Buzz Wing,Jet Stream,Tomb Buggy,Sea Shadow');
L('trap','fire','Fire Trap,Fire Crystal Trap'); L('trap','water','Water Trap,Water Crystal Trap'); L('trap','magic','Magic Trap,Arcane Trap');
L('trap','undead','Undead Trap,Bone Trap'); L('trap','earth','Earth Trap,Quartz Trap'); L('trap','air','Air Trap,Cloud Trap');
L('trap','life','Life Trap,Bloom Trap'); L('trap','tech','Tech Trap,Gear Trap'); L('trap','light','Light Trap,Sun Trap'); L('trap','dark','Dark Trap,Void Trap');
L('item','magic','Winged Boots,Sparkle Crown,Hat of Wonder,Pirate Hat,Golden Horseshoe,Dragon Fang');
L('item','fire','Ember Amulet'); L('item','water','Tide Pearl'); L('item','light','Sunstone'); L('item','dark','Shadow Crystal');
// ref: synthetic/unverified rows are quarantined (ids preserved in data/quarantine.json), not served.
const QUARANTINE = [['Kaos Sensei','magic','sensei'],['Sensei Boulder','earth','sensei'],['Spyro (Dark)','dark','skylander'],['Trap Shadow Jr','dark','skylander'],['Dark Edge','dark','skylander']]
  .map(([n, e, c]) => ({ id: slug(n), name: n, element: e, category: c, reason: 'synthetic placeholder, no matching real figure verified' }));
fs.writeFileSync(__dirname + '/../data/quarantine.json', JSON.stringify(QUARANTINE, null, 1) + '\n');
const ids = new Set(); out.forEach(f => { if (ids.has(f.id)) throw new Error('dup ' + f.id); ids.add(f.id); });
const EXP = __dirname + '/../data/catalog_expanded.json';
if (fs.existsSync(EXP)) { // ref: expanded catalog (an external catalog generator) supersedes the hand list; ids preserved
  const ex = JSON.parse(fs.readFileSync(EXP, 'utf8')).map(({ ref, ...f }) => f); const q = new Set(QUARANTINE.map(x => x.id));
  out.length = 0; ex.filter(f => !q.has(f.id)).forEach(f => out.push(f));
}
fs.writeFileSync(__dirname + '/../public/library.json', JSON.stringify(out));
console.log(out.length, 'figures');
