/**
 * /torimon-kurulum ve sunucu izolasyonu testleri.
 * discord.js kuruluysa gerçeği, `node_modules` yoksa aşağıdaki küçük taklidi kullanılır.
 * Yerel servisler (veritabanı, AI, ekonomi vb.) her zaman taklittir: `data/` klasörüne yazılmaz, ağa çıkılmaz.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as nodeModule from 'node:module';
import { fileURLToPath } from 'node:url';

const KOK = new URL('../src/', import.meta.url).href;
const kancaVar = typeof nodeModule.registerHooks === 'function';
let gercekDiscord = true;
try { import.meta.resolve('discord.js'); nodeModule.createRequire(import.meta.url).resolve('discord.js'); } catch { gercekDiscord = false; }

const DISCORD_TAKLIDI = `
const bit = n => 1n << BigInt(n);
export const PermissionFlagsBits = { KickMembers: bit(1), BanMembers: bit(2), Administrator: bit(3), ManageChannels: bit(4),
  ManageGuild: bit(5), AddReactions: bit(6), ViewChannel: bit(10), SendMessages: bit(11), ManageMessages: bit(13),
  EmbedLinks: bit(14), AttachFiles: bit(15), ReadMessageHistory: bit(16), ManageRoles: bit(28), ManageThreads: bit(34),
  CreatePublicThreads: bit(35), CreatePrivateThreads: bit(36), SendMessagesInThreads: bit(38), PinMessages: bit(51) };
export const ChannelType = { GuildText: 0, GuildVoice: 2, GuildCategory: 4, GuildAnnouncement: 5, GuildForum: 15 };
export const ChannelFlags = { Pinned: 2 };
export const SortOrderType = { LatestActivity: 0, CreationDate: 1 };
export const ForumLayoutType = { NotSet: 0, ListView: 1, GalleryView: 2 };
export const ButtonStyle = { Primary: 1, Secondary: 2, Success: 3, Danger: 4, Link: 5 };
export const ComponentType = { ActionRow: 1, Button: 2 };
export const MessageFlags = { Ephemeral: 64 };
export const Events = { GuildMemberAdd: 'guildMemberAdd', MessageCreate: 'messageCreate' };
class Kurucu { constructor() { this.data = {}; } koy(k, v) { this.data[k] = v; return this; } toJSON() { return JSON.parse(JSON.stringify(this.data)); } }
export class EmbedBuilder extends Kurucu {
  setColor(v) { return this.koy('color', v); } setTitle(v) { return this.koy('title', v); }
  setDescription(v) { return this.koy('description', v); } setFooter(v) { return this.koy('footer', v); }
  setImage(v) { return this.koy('image', { url: v }); } setThumbnail(v) { return this.koy('thumbnail', { url: v }); }
  setURL(v) { return this.koy('url', v); } setTimestamp() { return this; }
  addFields(...f) { return this.koy('fields', [...(this.data.fields || []), ...f.flat()]); }
}
export class ButtonBuilder extends Kurucu {
  setCustomId(v) { return this.koy('custom_id', v); } setLabel(v) { return this.koy('label', v); }
  setStyle(v) { return this.koy('style', v); } setEmoji(v) { return this.koy('emoji', v); } setURL(v) { return this.koy('url', v); }
}
export class ActionRowBuilder extends Kurucu {
  addComponents(...c) { this.components = [...(this.components || []), ...c.flat()]; return this; }
  toJSON() { return { type: 1, components: this.components.map(c => c.toJSON()) }; }
}
class Secenek extends Kurucu {
  setName(v) { return this.koy('name', v); } setDescription(v) { return this.koy('description', v); }
  setRequired(v) { return this.koy('required', v); } addChoices(...c) { return this.koy('choices', c.flat()); }
  setMaxLength(v) { return this.koy('max_length', v); }
}
export class SlashCommandBuilder extends Secenek {
  setDefaultMemberPermissions(v) { return this.koy('default_member_permissions', String(v)); }
  setDMPermission(v) { return this.koy('dm_permission', v); }
  ekle(f) { return this.koy('options', [...(this.data.options || []), f(new Secenek()).toJSON()]); }
  addStringOption(f) { return this.ekle(f); } addBooleanOption(f) { return this.ekle(f); }
}
`;

const VERITABANI_TAKLIDI = `
const depo = globalThis.__torimonTest.ayarlar;
export const sunucuAyarGetir = id => (depo[id] ??= {});
export const sunucuAyarGuncelle = (id, yeni) => (depo[id] = { ...sunucuAyarGetir(id), ...structuredClone(yeni) });
`;

const izler = (globalThis.__torimonTest = { ayarlar: {}, cagrilar: [] });

/** Bir yerel modülün dışa aktarımlarını, çağrıları kaydeden boş işlevlere çevirir. */
function casusKaynak(url) {
  const kaynak = fs.readFileSync(fileURLToPath(url), 'utf8');
  const adlar = new Set([...kaynak.matchAll(/^export\s+(?:async\s+)?(?:function\*?|const|let|class)\s+([\w$]+)/gm)].map(m => m[1]));
  for (const m of kaynak.matchAll(/^export\s*\{([^}]*)\}/gm)) {
    for (const p of m[1].split(',')) if (p.trim()) adlar.add(p.trim().split(/\s+as\s+/).pop());
  }
  // Gerçekte async olanlar taklitte de söz (promise) döndürür; çağıranlar `.catch` zincirler.
  const asenkron = ad => new RegExp(`async\\s+function\\*?\\s+${ad.replaceAll('$', '\\$')}\\b|\\b${ad.replaceAll('$', '\\$')}\\s*=\\s*async\\b`).test(kaynak);
  return [...adlar].map(ad => `export const ${ad} = ${asenkron(ad) ? 'async ' : ''}() => { globalThis.__torimonTest.cagrilar.push('${ad}'); };`).join('\n');
}

const GERCEK = /\/(config\/(tema|torimonTema)|services\/(torimonMimariServisi|sunucuMimarisiServisi|kageDevServisi)|commands\/(torimonKurulum|sunucuKur|guncelleme)|events\/(guildMemberAdd|messageCreate))\.js$/;

if (kancaVar) {
  nodeModule.registerHooks({
    resolve(ad, baglam, sonraki) {
      if (ad === 'discord.js' && !gercekDiscord) return { url: 'taklit:discord', shortCircuit: true };
      return sonraki(ad, baglam);
    },
    load(url, baglam, sonraki) {
      const modul = source => ({ format: 'module', source, shortCircuit: true });
      if (url === 'taklit:discord') return modul(DISCORD_TAKLIDI);
      if (url.startsWith(KOK) && !GERCEK.test(url)) {
        return modul(url.endsWith('/veritabaniServisi.js') ? VERITABANI_TAKLIDI : casusKaynak(url));
      }
      return sonraki(url, baglam);
    }
  });
}

const atla = kancaVar ? false : 'node:module registerHooks yok (Node 22.15+ gerekir)';
const D = kancaVar ? await import('discord.js') : {};
const servis = kancaVar ? await import('../src/services/torimonMimariServisi.js') : {};
const komut = kancaVar ? await import('../src/commands/torimonKurulum.js') : {};
const tema = kancaVar ? await import('../src/config/torimonTema.js') : {};
const uyeOlayi = kancaVar ? await import('../src/events/guildMemberAdd.js') : {};
const mesajOlayi = kancaVar ? await import('../src/events/messageCreate.js') : {};
const kageDev = kancaVar ? await import('../src/services/kageDevServisi.js') : {};
const sunucuKur = kancaVar ? await import('../src/commands/sunucuKur.js') : {};
const guncelleme = kancaVar ? await import('../src/commands/guncelleme.js') : {};
const P = D.PermissionFlagsBits;
const T = D.ChannelType;

// ---------------------------------------------------------------- Sahte Discord

let sayac = 1000;
const yeniId = () => String(++sayac);
const json = x => (typeof x?.toJSON === 'function' ? x.toJSON() : x);
const izinSeti = bitler => ({ bitfield: bitler.reduce((a, b) => a | b, 0n), has(b) { return Boolean(this.bitfield & P.Administrator) || (this.bitfield & b) === b; } });
const bitTopla = x => (Array.isArray(x) ? x.reduce((a, b) => a | b, 0n) : BigInt(x ?? 0n));

function sahteGuild({ topluluk = true, pin = true, eksik = [] } = {}) {
  const islem = { rol: 0, kanal: 0, mesaj: 0, duzenleme: 0, sabit: 0, izin: 0, tasima: 0, silme: 0 };
  const id = yeniId();
  const botBit = Object.entries(P).filter(([ad]) => ad !== 'Administrator' && !eksik.includes(ad) && (pin || ad !== 'PinMessages')).map(([, b]) => b);
  const bot = { id: yeniId(), permissions: izinSeti(botBit), roles: { highest: { position: 50 } } };
  const kanallar = new Map();
  const roller = new Map([[id, { id, name: '@everyone', position: 0, permissions: izinSeti([]) }]]);

  function mesajYap(kanal, icerik, mesajId = yeniId()) {
    islem.mesaj++;
    return {
      id: mesajId, author: { id: bot.id }, pinned: false, icerik,
      get embeds() { return this.icerik.embeds.map(json); },
      async edit(yeni) { islem.duzenleme++; this.icerik = yeni; },
      async pin() { assert.ok(pin, 'PinMessages olmadan pin çağrıldı'); islem.sabit++; this.pinned = true; }
    };
  }
  const bulunamadi = kod => Object.assign(new Error('Unknown'), { code: kod });

  function kanalYap(o) {
    for (const izin of o.permissionOverwrites ?? []) {
      for (const b of [...izin.allow, ...izin.deny]) assert.ok(bot.permissions.has(b), `50013: ${o.name}`);
    }
    const izinler = liste => new Map(liste.map(i => [i.id, { id: i.id, type: i.type, allow: { bitfield: bitTopla(i.allow) }, deny: { bitfield: bitTopla(i.deny) } }]));
    const mesajlar = new Map();
    const konular = new Map();
    const kanal = {
      id: yeniId(), name: o.name, type: o.type, parentId: o.parent ?? null, secenek: o, mesajlar, konular,
      isTextBased: () => o.type !== T.GuildCategory,
      permissionOverwrites: { cache: izinler(o.permissionOverwrites ?? []), async set(l) { islem.izin++; this.cache = izinler(l); } },
      async setParent(p) { islem.tasima++; this.parentId = p; },
      async delete() { islem.silme++; },
      async send(icerik) { const m = mesajYap(kanal, icerik); mesajlar.set(m.id, m); return m; },
      messages: {
        async fetch(a) { if (typeof a === 'object') return mesajlar; if (mesajlar.has(a)) return mesajlar.get(a); throw bulunamadi(10008); },
        async fetchPins() { return { items: [...mesajlar.values()].filter(m => m.pinned), hasMore: false }; }
      }
    };
    if (o.type === T.GuildForum) {
      delete kanal.send;
      kanal.threads = {
        async create({ name, message }) {
          const konu = { id: yeniId(), name, ownerId: bot.id, parentId: kanal.id, archived: false, sabit: false, flags: { has: () => konu.sabit } };
          const m = mesajYap(kanal, message, konu.id);
          konu.fetchStarterMessage = async () => m;
          konu.pin = async () => { islem.sabit++; konu.sabit = true; };
          konular.set(konu.id, konu);
          return konu;
        },
        async fetch(k) { if (konular.has(k)) return konular.get(k); throw bulunamadi(10003); },
        async fetchActive() { return { threads: konular }; }
      };
    }
    kanallar.set(kanal.id, kanal);
    return kanal;
  }

  return {
    id, name: 'Torimon Test', features: topluluk ? ['COMMUNITY'] : [], memberCount: 3, islem, bot, kanalYap,
    members: { me: bot },
    roles: {
      cache: roller,
      async fetch(r) { return r ? roller.get(r) ?? null : roller; },
      async create(o) {
        for (const b of o.permissions) assert.ok(bot.permissions.has(b), '50013: rol');
        islem.rol++;
        for (const r of roller.values()) if (r.position > 0) r.position++;
        const rol = { id: yeniId(), name: o.name, secenek: o, managed: false, position: 1, permissions: izinSeti(o.permissions) };
        roller.set(rol.id, rol);
        return rol;
      },
      async setPositions(l) { for (const { role, position } of l) roller.get(role).position = position; },
    },
    channels: {
      cache: kanallar,
      async fetch(k) { return k ? kanallar.get(k) ?? null : kanallar; },
      async create(o) { islem.kanal++; return kanalYap(o); }
    }
  };
}

const kur = (guild, secenekler) => servis.torimonMimarisiInsaEt(guild, secenekler);
const kanal = (guild, ad) => [...guild.channels.cache.values()].find(k => k.name === ad);
const rol = (guild, ad) => [...guild.roles.cache.values()].find(r => r.name === ad);
const ayar = guild => izler.ayarlar[guild.id];
const izin = (guild, k, kimlik) => {
  const o = kanal(guild, k).permissionOverwrites.cache.get(kimlik);
  return { ac: b => Boolean(o && o.allow.bitfield & b), kapa: b => Boolean(o && o.deny.bitfield & b) };
};
const tumMesajlar = guild => [...guild.channels.cache.values()].flatMap(k => [
  ...[...k.mesajlar.values()].map(m => ({ kanal: k.name, embeds: m.embeds, icerik: m.icerik }))
]);

// ---------------------------------------------------------------- Testler

test('ilk kurulum 4 rol, 3 kategori, 9 kanal ve 4 sabitli mesaj açar', { skip: atla }, async () => {
  const guild = sahteGuild();
  const { rapor, saglik } = await kur(guild);

  assert.equal(rapor.rolYeni.length, 4);
  assert.equal(rapor.kategoriYeni.length, 3);
  assert.equal(rapor.kanalYeni.length, 9);
  assert.equal(guild.islem.kanal, 12);
  assert.equal(guild.islem.mesaj, 4);
  assert.equal(guild.islem.sabit, 4);
  assert.equal(kanal(guild, 'oneriler-feedback').type, T.GuildForum);
  assert.equal(kanal(guild, 'bug-raporlari').secenek.availableTags.length, 6);
  assert.equal(kanal(guild, 'duyurular-news').type, T.GuildAnnouncement);
  assert.ok(saglik.rolSirasi && saglik.forum && saglik.duyuru);

  const sira = ['Founder', 'Bug Hunter', 'Beta Tester', 'Member'].map(ad => rol(guild, ad).position);
  assert.deepEqual(sira, [...sira].sort((a, b) => b - a), 'rol sırası yüksekten düşüğe');

  const beta = tumMesajlar(guild).find(m => m.kanal === 'kapali-beta');
  for (const ad of ['grup', 'optIn', 'store']) {
    for (const e of beta.embeds) assert.ok(e.description.includes(tema.TORIMON_VARSAYILAN_LINKLER[ad]), ad);
  }

  const kayit = ayar(guild);
  assert.equal(kayit.sunucuTuru, 'torimon');
  assert.equal(kayit.otoRolId, null);
  assert.equal(Object.keys(kayit.torimon.roller).length, 4);
  assert.equal(Object.keys(kayit.torimon.kanallar).length, 9);
  assert.equal(Object.keys(kayit.torimon.mesajlar).length, 4);
});

test('izin matrisi: beta kanalları yalnız beta rollerine açık', { skip: atla }, async () => {
  const guild = sahteGuild();
  await kur(guild);
  const [hunter, tester, member] = ['Bug Hunter', 'Beta Tester', 'Member'].map(ad => rol(guild, ad).id);

  for (const k of ['beta-sohbet', 'bug-raporlari', 'beta-log']) {
    assert.ok(izin(guild, k, guild.id).kapa(P.ViewChannel), `${k} everyone`);
    assert.ok(izin(guild, k, member).kapa(P.ViewChannel), `${k} member`);
    for (const r of [hunter, tester]) assert.ok(izin(guild, k, r).ac(P.ViewChannel), `${k} beta`);
  }
  assert.ok(izin(guild, 'beta-log', hunter).kapa(P.SendMessages));
  assert.ok(izin(guild, 'beta-sohbet', hunter).ac(P.SendMessages));
  assert.ok(izin(guild, 'genel-sohbet', guild.id).kapa(P.ViewChannel));
  assert.ok(izin(guild, 'genel-sohbet', member).ac(P.SendMessages));
  assert.ok(izin(guild, 'kurallar-rules', guild.id).kapa(P.SendMessages));
});

test('ikinci kurulum tamamen etkisizdir', { skip: atla }, async () => {
  const guild = sahteGuild();
  await kur(guild);
  const once = { ...guild.islem };
  const { rapor } = await kur(guild);
  assert.deepEqual(guild.islem, once);
  assert.equal(rapor.rolYeni.length + rapor.kategoriYeni.length + rapor.kanalYeni.length + rapor.mesajYeni.length, 0);
  assert.equal(rapor.mesajVar.length, 4);
  assert.deepEqual(rapor.uyarilar, []);

  // Kayıt kaybolsa bile adlar ve mesaj başlıkları eşleşir.
  delete izler.ayarlar[guild.id];
  await kur(guild);
  assert.deepEqual(guild.islem, once);
});

test('sabitli-guncelle mesajları yerinde düzenler, elle açılmış kanal taşınır ama silinmez', { skip: atla }, async () => {
  const guild = sahteGuild();
  const eski = guild.kanalYap({ name: 'genel-sohbet', type: T.GuildText });
  const yabanci = guild.kanalYap({ name: 'ozel-oda', type: T.GuildText });
  const ozelRol = yeniId();
  eski.permissionOverwrites.cache.set(ozelRol, { id: ozelRol, type: 0, allow: { bitfield: P.ViewChannel }, deny: { bitfield: 0n } });

  const ilk = await kur(guild);
  assert.deepEqual(ilk.rapor.tasinan, ['genel-sohbet']);
  assert.ok(eski.permissionOverwrites.cache.has(ozelRol), 'özel izin korunur');
  assert.ok(eski.permissionOverwrites.cache.get(guild.id).deny.bitfield & P.ViewChannel);

  const store = 'https://example.com/yeni-magaza';
  const uyarili = await kur(guild, { betaLinkler: { store } });
  assert.ok(uyarili.rapor.uyarilar.some(u => u.includes('sabitli-guncelle')));
  const { rapor } = await kur(guild, { sabitliGuncelle: true });
  assert.equal(rapor.mesajGuncel.length, 4);
  assert.equal(guild.islem.mesaj, 4);
  assert.equal(guild.islem.sabit, 4, 'tekrar sabitlenmez');
  assert.ok(tumMesajlar(guild).find(m => m.kanal === 'kapali-beta').embeds[0].description.includes(store));
  assert.equal(guild.islem.silme, 0);
  assert.ok(guild.channels.cache.has(yabanci.id));
});

test('geçici API hatasında kopya mesaj gönderilmez', { skip: atla }, async () => {
  const guild = sahteGuild();
  await kur(guild);
  kanal(guild, 'kapali-beta').messages.fetch = async () => { throw Object.assign(new Error('503'), { code: 0 }); };
  const { rapor } = await kur(guild);
  assert.equal(guild.islem.mesaj, 4);
  assert.ok(rapor.uyarilar.some(u => u.includes('kapaliBeta')));
});

test('COMMUNITY kapalıysa ve forum istenmezse metin kanalına düşer', { skip: atla }, async () => {
  const guild = sahteGuild({ topluluk: false });
  const { rapor } = await kur(guild);
  for (const ad of ['oneriler-feedback', 'bug-raporlari', 'duyurular-news']) assert.equal(kanal(guild, ad).type, T.GuildText, ad);
  assert.ok(rapor.notlar.some(n => n.includes('COMMUNITY')));
  assert.equal(guild.islem.mesaj, 4);
  assert.equal(guild.islem.sabit, 4);

  const forumsuz = sahteGuild();
  await kur(forumsuz, { forumKullan: false });
  assert.equal(kanal(forumsuz, 'bug-raporlari').type, T.GuildText);
  assert.equal(kanal(forumsuz, 'duyurular-news').type, T.GuildAnnouncement);
});

test('PinMessages yoksa kurulum uyarıyla tamamlanır', { skip: atla }, async () => {
  const guild = sahteGuild({ pin: false, topluluk: false });
  const { rapor, saglik } = await kur(guild);
  assert.equal(guild.islem.mesaj, 4);
  assert.equal(guild.islem.sabit, 0);
  assert.equal(saglik.pinIzni, false);
  assert.ok(rapor.uyarilar.includes('PinMessages izni eksik: mesajlar gönderildi ama sabitlenemedi.'));
});

test('zorunlu izin eksikse hiçbir şey yazılmadan durur', { skip: atla }, async () => {
  const guild = sahteGuild({ eksik: ['ManageChannels'] });
  await assert.rejects(kur(guild), /ManageChannels/);
  assert.equal(guild.islem.rol + guild.islem.kanal + guild.islem.mesaj, 0);
});

test('Kage sunucusunda kurulum reddedilir', { skip: atla }, async () => {
  const hazirla = [
    g => { izler.ayarlar[g.id] = { sunucuTuru: 'kage' }; },
    g => { izler.ayarlar[g.id] = { shinobiRolId: '1' }; },
    ...['kage-duyuru', 'sogun-meclisi', '🏯・şogun-meclisi'].map(name => g => { g.kanalYap({ name, type: T.GuildText }); })
  ];
  for (const f of hazirla) {
    const guild = sahteGuild();
    f(guild);
    const once = JSON.stringify(ayar(guild) ?? {});
    await assert.rejects(kur(guild), /reddedildi/);
    assert.equal(guild.islem.rol + guild.islem.kanal + guild.islem.mesaj, 0);
    assert.equal(JSON.stringify(ayar(guild) ?? {}), once);
  }
});

test('beta linklerinde yalnız https kabul edilir', { skip: atla }, async () => {
  const { httpsUrlDogrula } = servis;
  for (const kotu of ['http://example.com', 'javascript:alert(1)', 'example.com', 'https://', 'https://a:b@example.com', '']) {
    assert.equal(httpsUrlDogrula(kotu), null, kotu);
  }
  assert.equal(httpsUrlDogrula(' https://example.com/x '), 'https://example.com/x');

  const guild = sahteGuild();
  const { rapor, torimon } = await kur(guild, { betaLinkler: { grup: 'http://kotu.example', store: 'https://example.com/store' } });
  assert.equal(torimon.betaLinkler.grup, tema.TORIMON_VARSAYILAN_LINKLER.grup);
  assert.equal(torimon.betaLinkler.store, 'https://example.com/store');
  assert.ok(rapor.uyarilar.some(u => u.includes('reddedildi (grup)')));
});

test('mesajlarda Kage markası, uzun tire veya yasaklı ifade yok ve Discord sınırları aşılmaz', { skip: atla }, async () => {
  const guild = sahteGuild({ topluluk: false });
  await kur(guild);
  const mesajlar = tumMesajlar(guild);
  assert.equal(mesajlar.length, 4);
  for (const m of mesajlar) {
    const metin = JSON.stringify([m.embeds, (m.icerik.components ?? []).map(json)]);
    assert.doesNotMatch(metin, /[\u2013\u2014]|kage|samuray|samurai|handcrafted|el yapımı/i);
    assert.ok(m.embeds.reduce((t, e) => t + e.title.length + e.description.length + e.footer.text.length, 0) <= 6000);
    for (const e of m.embeds) assert.ok(e.description.length <= 4096);
    assert.deepEqual(m.icerik.allowedMentions, { parse: [] });
  }
});

// ---------------------------------------------------------------- Komut ve butonlar

function sahteEtkilesim(guild, secenek = {}, { tik, yonetici = true } = {}) {
  const yanitlar = [];
  let bitti;
  const bitis = new Promise(r => { bitti = r; });
  const user = { id: 'yonetici' };
  return {
    guild, user, yanitlar, bitis,
    memberPermissions: { has: () => yonetici },
    options: { getString: ad => secenek[ad] ?? null, getBoolean: ad => secenek[ad] ?? null },
    async deferReply(o) { this.ertelendi = o; },
    async editReply(o) {
      yanitlar.push(o);
      return {
        createMessageComponentCollector() {
          const d = {};
          setImmediate(async () => {
            if (tik) await d.collect({ customId: tik, user, update: async u => yanitlar.push(u) });
            else d.end();
            bitti();
          });
          return { on: (ad, f) => { d[ad] = f; }, stop() { d.end(); } };
        }
      };
    }
  };
}

test('komut: önizleme yazmaz, onay kurar, iptal/süre/Kage/yetkisiz kurmaz', { skip: atla }, async () => {
  const tanim = komut.data.toJSON();
  assert.equal(tanim.name, 'torimon-kurulum');
  assert.deepEqual(tanim.options.map(o => o.name), ['mod', 'dil', 'beta-grup-link', 'beta-optin-link', 'beta-store-link', 'sabitli-guncelle', 'forum-kullan', 'beta-rol-serbest']);

  const yazilan = g => g.islem.rol + g.islem.kanal + g.islem.mesaj;
  const guild = sahteGuild();
  const onizle = sahteEtkilesim(guild, { mod: 'onizle' });
  await komut.execute(onizle);
  assert.equal(onizle.ertelendi.flags, D.MessageFlags.Ephemeral);
  assert.equal(onizle.yanitlar[0].components, undefined);
  assert.equal(yazilan(guild), 0);

  for (const tik of ['torimon_kur_iptal', undefined]) {
    const e = sahteEtkilesim(guild, {}, { tik });
    await komut.execute(e);
    await e.bitis;
    assert.match(e.yanitlar.at(-1).content, /iptal/);
    assert.equal(yazilan(guild), 0);
  }

  const yetkisiz = sahteEtkilesim(guild, {}, { yonetici: false });
  await komut.execute(yetkisiz);
  assert.equal(yazilan(guild), 0);

  const kage = sahteGuild();
  kage.kanalYap({ name: '📢・kage-duyuru', type: T.GuildText });
  const red = sahteEtkilesim(kage);
  await komut.execute(red);
  assert.match(json(red.yanitlar[0].embeds[0]).description, /Kage/);
  assert.equal(yazilan(kage), 0);

  const onay = sahteEtkilesim(guild, { 'beta-rol-serbest': false }, { tik: 'torimon_kur_onayla' });
  await komut.execute(onay);
  await onay.bitis;
  assert.equal(guild.islem.kanal, 12);
  assert.equal(ayar(guild).torimon.betaRolSerbest, false);
  const satirlar = JSON.stringify(tumMesajlar(guild).map(m => (m.icerik.components ?? []).map(json)));
  assert.ok(!satirlar.includes('torimon:rol:beta'));
});

test('kalıcı butonlar: member, beta aç/kapa, beta-link ve güvenlik', { skip: atla }, async () => {
  const guild = sahteGuild();
  await kur(guild);
  const uyeRolleri = new Map();
  const member = { roles: { cache: uyeRolleri, add: async r => uyeRolleri.set(r.id, r), remove: async r => uyeRolleri.delete(r.id) } };
  const bas = async customId => {
    assert.ok(customId.startsWith(komut.butonOnek));
    let son;
    await komut.buton({ guild, member, customId, deferReply: async () => {}, editReply: async o => { son = o.content; } });
    return son;
  };

  await bas('torimon:rol:member');
  assert.ok(uyeRolleri.has(rol(guild, 'Member').id));
  assert.match(await bas('torimon:rol:member'), /zaten var/);
  await bas('torimon:rol:beta');
  assert.ok(uyeRolleri.has(rol(guild, 'Beta Tester').id));
  await bas('torimon:rol:beta');
  assert.ok(!uyeRolleri.has(rol(guild, 'Beta Tester').id));

  const link = await bas('torimon:beta-link');
  for (const ad of ['grup', 'optIn', 'store']) assert.ok(link.includes(tema.TORIMON_VARSAYILAN_LINKLER[ad]));
  assert.ok(link.length <= 2000);

  ayar(guild).torimon.betaRolSerbest = false;
  await bas('torimon:rol:beta');
  assert.ok(!uyeRolleri.has(rol(guild, 'Beta Tester').id));

  uyeRolleri.clear();
  rol(guild, 'Member').permissions = izinSeti([P.Administrator]);
  await bas('torimon:rol:member');
  assert.equal(uyeRolleri.size, 0, 'yönetim izni taşıyan rol dağıtılmaz');
});

// ---------------------------------------------------------------- Sunucu izolasyonu

test('guildMemberAdd: Torimon sunucusunda susar, diğer sunucularda aynen çalışır', { skip: atla }, async () => {
  const dene = async sunucuTuru => {
    izler.cagrilar.length = 0;
    const id = yeniId();
    izler.ayarlar[id] = { sunucuTuru, roninRolId: 'ronin', hosgeldinKanalId: 'hg' };
    const iz = { rol: 0, mesaj: [] };
    const hg = { id: 'hg', name: 'hoş-geldin', isTextBased: () => true, send: async m => iz.mesaj.push(m) };
    await uyeOlayi.execute({
      guild: {
        id, name: 'G', memberCount: 5,
        roles: { cache: new Map(), fetch: async () => ({ id: 'ronin', name: 'Ronin' }) },
        channels: { cache: { get: () => undefined, find: f => [hg].find(f) }, fetch: async () => hg }
      },
      user: { bot: false, tag: 'u#1', displayName: 'u', displayAvatarURL: () => 'https://example.com/a.png' },
      roles: { add: async () => { iz.rol++; } },
      toString: () => '<@1>'
    });
    return { ...iz, cagrilar: [...izler.cagrilar] };
  };

  const torimon = await dene('torimon');
  assert.deepEqual(torimon, { rol: 0, mesaj: [], cagrilar: [] });
  for (const tur of [undefined, 'kage']) {
    const kage = await dene(tur);
    assert.equal(kage.rol, 1);
    assert.equal(kage.mesaj.length, 1);
    assert.ok(kage.cagrilar.includes('katilimKaydet'));
  }
});

test('messageCreate: Torimon sunucusunda susar, diğer sunucularda Kage kancaları çalışır', { skip: atla }, async () => {
  const dene = async sunucuTuru => {
    izler.cagrilar.length = 0;
    const id = yeniId();
    izler.ayarlar[id] = { sunucuTuru };
    const iz = [];
    const kaydet = ad => async () => { iz.push(ad); };
    await mesajOlayi.execute({
      id: 'm', content: 'merhaba millet', author: { id: 'u', bot: false, username: 'u' },
      guild: { id, channels: { cache: new Map() } }, client: { user: { id: 'bot' } },
      member: { permissions: { has: () => false }, roles: { cache: new Map() } },
      channel: { id: 'k', name: 'duvar', send: kaydet('send'), sendTyping: kaydet('typing') },
      mentions: { has: () => false, users: new Map() }, attachments: new Map(), stickers: new Map(), reference: null,
      reply: kaydet('reply'), react: kaydet('react')
    });
    return { iz, cagrilar: [...izler.cagrilar] };
  };

  assert.deepEqual(await dene('torimon'), { iz: [], cagrilar: [] });
  for (const tur of [undefined, 'kage']) {
    const { cagrilar } = await dene(tur);
    for (const kanca of ['otomodKontrol', 'mesajXpEkle']) assert.ok(cagrilar.includes(kanca), `${tur}: ${kanca}`);
  }
});

test('kageDevServisi: Torimon sunucusuna #kage-dev açmaz ve changelog göndermez', { skip: atla }, async t => {
  // Duyurulan sürüm kaydı gerçek `data/` klasörüne yazılmasın.
  t.mock.method(fs, 'mkdirSync', () => {});
  t.mock.method(fs, 'writeFileSync', () => {});
  const eskiGuildId = process.env.GUILD_ID;
  delete process.env.GUILD_ID;
  t.after(() => { if (eskiGuildId !== undefined) process.env.GUILD_ID = eskiGuildId; });

  const torimon = sahteGuild();
  const elle = sahteGuild();
  const eskiKanal = elle.kanalYap({ name: 'kage-dev', type: T.GuildText });
  for (const g of [torimon, elle]) izler.ayarlar[g.id] = { sunucuTuru: 'torimon' };
  const kage = sahteGuild();
  for (const g of [torimon, elle, kage]) g.channels.cache.find = f => [...g.channels.cache.values()].find(f);
  const client = {
    ws: { ping: 1 },
    user: { displayAvatarURL: () => 'https://example.com/a.png' },
    guilds: { cache: new Map([torimon, elle, kage].map(g => [g.id, g])) }
  };

  await kageDev.kageDevKontrolEtVeDuyur(client, true);

  assert.equal(torimon.islem.kanal + torimon.islem.mesaj, 0);
  assert.equal(eskiKanal.mesajlar.size, 0);
  assert.equal(kanal(kage, 'kage-dev').mesajlar.size, 1);
});

test('/sunucu-kur: Torimon sunucusunda reddeder, hiçbir rol veya kanala dokunmaz', { skip: atla }, async () => {
  const guild = sahteGuild();
  izler.ayarlar[guild.id] = { sunucuTuru: 'torimon' };
  for (const secenek of [{}, { mod: 'onizle' }, { 'kopya-sil': true }]) {
    const e = sahteEtkilesim(guild, secenek, { tik: 'kurulum_onayla' });
    e.guildId = guild.id;
    await sunucuKur.execute(e);
    assert.equal(e.ertelendi.flags, D.MessageFlags.Ephemeral);
    assert.equal(e.yanitlar.length, 1);
    assert.match(e.yanitlar[0].content, /Torimon.*\/torimon-kurulum/s);
    assert.equal(e.yanitlar[0].components, undefined);
  }
  assert.deepEqual(Object.values(guild.islem).filter(Boolean), []);
  assert.equal(guild.roles.cache.size, 1);
  assert.equal(guild.channels.cache.size, 0);
  assert.deepEqual(ayar(guild), { sunucuTuru: 'torimon' });
});

test('/guncelleme: Torimon sunucusunda reddeder, Kage changelog göstermez ve hiçbir sunucuya duyurmaz', { skip: atla }, async t => {
  const eskiGuildId = process.env.GUILD_ID;
  delete process.env.GUILD_ID;
  t.after(() => { if (eskiGuildId !== undefined) process.env.GUILD_ID = eskiGuildId; });

  const torimon = sahteGuild();
  const kage = sahteGuild();
  izler.ayarlar[torimon.id] = { sunucuTuru: 'torimon' };
  for (const g of [torimon, kage]) g.channels.cache.find = f => [...g.channels.cache.values()].find(f);
  const client = {
    ws: { ping: 1 },
    user: { displayAvatarURL: () => 'https://example.com/a.png' },
    guilds: { cache: new Map([torimon, kage].map(g => [g.id, g])) }
  };
  const calistir = async (guild, secenek) => {
    const e = sahteEtkilesim(guild, secenek);
    const dogrudan = [];
    Object.assign(e, { client, guildId: guild.id, async reply(o) { dogrudan.push(o); } });
    await guncelleme.execute(e);
    return { e, dogrudan };
  };

  for (const secenek of [{}, { kanala_duyur: false }, { kanala_duyur: true }]) {
    const { e, dogrudan } = await calistir(torimon, secenek);
    assert.equal(dogrudan.length, 1);
    assert.equal(dogrudan[0].flags, D.MessageFlags.Ephemeral);
    assert.match(dogrudan[0].content, /Kage-95.*Torimon/s);
    assert.equal(dogrudan[0].embeds, undefined);
    assert.equal(dogrudan[0].components, undefined);
    assert.equal(e.ertelendi, undefined);
    assert.equal(e.yanitlar.length, 0);
  }
  for (const g of [torimon, kage]) assert.deepEqual(Object.values(g.islem).filter(Boolean), []);

  // Kage sunucusunda davranış aynı: changelog kartı herkese açık yanıt olarak gelir.
  const { dogrudan } = await calistir(kage, {});
  assert.equal(dogrudan[0].embeds.length, 1);
  assert.equal(dogrudan[0].flags, undefined);
});
