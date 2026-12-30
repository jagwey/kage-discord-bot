/**
 * Lunax köprüsü testleri: yerel admin API'si, özel #lunax kanalı, silme onayı ve /lunax-yetki.
 * Discord nesneleri, veritabanı ve yapay zeka taklittir: ağa çıkılmaz, `data/` klasörüne yazılmaz.
 */
import test, { after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import * as nodeModule from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const KOK = new URL('../src/', import.meta.url).href;
const kancaVar = typeof nodeModule.registerHooks === 'function';
const atla = kancaVar ? false : 'node:module registerHooks yok (Node 22.15+ gerekir)';
const izler = (globalThis.__lunaxTest = { ayarlar: {}, cagrilar: [], ai: null, aiIstekleri: [] });

const VERITABANI_TAKLIDI = `
const depo = globalThis.__lunaxTest.ayarlar;
export const sunucuAyarGetir = id => (depo[id] ??= {});
export const sunucuAyarGuncelle = (id, yeni) => (depo[id] = { ...sunucuAyarGetir(id), ...structuredClone(yeni) });
`;
const AI_TAKLIDI = `
export async function akilliAiUret(o) { const t = globalThis.__lunaxTest; t.aiIstekleri.push(o); if (t.ai instanceof Error) throw t.ai; return { metin: t.ai }; }
`;

/** Yerel modülün dışa aktarımlarını, çağrıları kaydeden boş işlevlere çevirir. */
function casusKaynak(url) {
  const kaynak = fs.readFileSync(fileURLToPath(url), 'utf8');
  const adlar = new Set([...kaynak.matchAll(/^export\s+(?:async\s+)?(?:function\*?|const|let|class)\s+([\w$]+)/gm)].map(m => m[1]));
  for (const m of kaynak.matchAll(/^export\s*\{([^}]*)\}/gm)) {
    for (const p of m[1].split(',')) if (p.trim()) adlar.add(p.trim().split(/\s+as\s+/).pop());
  }
  return [...adlar].map(ad => `export function ${ad}() { globalThis.__lunaxTest.cagrilar.push('${ad}'); }`).join('\n');
}

const GERCEK = /\/(config\/(tema|torimonTema)|services\/(lunax\w+|torimonMimariServisi)|commands\/lunaxYetki|events\/(messageCreate|interactionCreate))\.js$|\?gercek$/;

if (kancaVar) {
  nodeModule.registerHooks({
    load(url, baglam, sonraki) {
      if (!url.startsWith(KOK) || GERCEK.test(url)) return sonraki(url, baglam);
      let source;
      if (url.endsWith('/veritabaniServisi.js')) source = VERITABANI_TAKLIDI;
      else source = casusKaynak(url);
      if (url.endsWith('/aiRouterServisi.js')) source = source.replace(/^export function akilliAiUret\(.*$/m, '') + AI_TAKLIDI;
      return { format: 'module', source, shortCircuit: true };
    }
  });
}

const D = await import('discord.js');
const P = D.PermissionFlagsBits;
const T = D.ChannelType;
const eylem = kancaVar ? await import('../src/services/lunaxEylemServisi.js') : {};
const admin = kancaVar ? await import('../src/services/lunaxAdminServisi.js') : {};
const mesajOlayi = kancaVar ? await import('../src/events/messageCreate.js') : {};
const etkilesimOlayi = kancaVar ? await import('../src/events/interactionCreate.js') : {};
const komut = kancaVar ? await import('../src/commands/lunaxYetki.js') : {};

const gecici = fs.mkdtempSync(path.join(os.tmpdir(), 'lunax-test-'));
const DENETIM = path.join(gecici, 'lunax_audit.jsonl');
if (kancaVar) eylem.denetimDosyasiAyarla(DENETIM);
const denetim = () => (fs.existsSync(DENETIM) ? fs.readFileSync(DENETIM, 'utf8').trim().split('\n').filter(Boolean).map(s => JSON.parse(s)) : []);

const sunucular = [];
beforeEach(() => {
  fs.rmSync(DENETIM, { force: true });
  Object.assign(izler, { cagrilar: [], ai: null, aiIstekleri: [] });
});
after(() => {
  for (const s of sunucular) { s.closeAllConnections(); s.close(); }
  fs.rmSync(gecici, { recursive: true, force: true });
});

// ---------------------------------------------------------------- Sahte Discord

let sayac = 100000000000000000n;
const yeniId = () => String(++sayac);
const topla = x => (Array.isArray(x) ? x.reduce((a, b) => a | b, 0n) : BigInt(x ?? 0n));
const izinSeti = bitler => { const bitfield = topla(bitler); return { bitfield, has: b => (bitfield & b) === b }; };
const yazilar = icerik => JSON.stringify(icerik, (_k, v) => (typeof v === 'bigint' ? String(v) : v));

function sahteGuild({ botIzinleri } = {}) {
  const id = yeniId();
  const islem = { silme: 0, kanal: 0 };
  const bot = {
    id: yeniId(), user: { bot: true }, roles: { highest: { position: 50 } },
    permissions: izinSeti(botIzinleri ?? Object.entries(P).filter(([a]) => a !== 'Administrator').map(([, b]) => b))
  };
  const kanallar = new Map();
  const roller = new Map([[id, { id, name: '@everyone', position: 0, permissions: izinSeti([]) }]]);
  const uyeler = new Map();
  const ortu = liste => new Map(liste.map(o => [o.id, { id: o.id, type: o.type, allow: { bitfield: topla(o.allow) }, deny: { bitfield: topla(o.deny) } }]));

  const guild = { id, name: 'Test', ownerId: yeniId(), features: [], memberCount: 3, islem, bot, uyeler };
  guild.uyeYap = () => {
    const uye = { id: yeniId(), user: { bot: false }, verilen: [], alinan: [] };
    uye.roles = { async add(r) { uye.verilen.push(r); }, async remove(r) { uye.alinan.push(r); } };
    uyeler.set(uye.id, uye);
    return uye;
  };
  guild.kanalYap = o => {
    const mesajlar = new Map();
    const kanal = {
      id: yeniId(), name: o.name, type: o.type ?? T.GuildText, parentId: o.parent ?? null, topic: o.topic ?? null, rawPosition: 0, mesajlar,
      isTextBased: () => o.type !== T.GuildCategory,
      permissionOverwrites: { cache: ortu(o.permissionOverwrites ?? []), async set(l) { this.cache = ortu(l); } },
      async edit(d) { if (d.name) this.name = d.name; if (d.topic !== undefined) this.topic = d.topic; this.sonDuzenleme = d; return this; },
      async delete() { islem.silme++; kanallar.delete(this.id); },
      async sendTyping() {},
      async send(icerik) {
        const m = { id: yeniId(), author: { id: bot.id, bot: true, username: 'kage' }, content: icerik.content ?? '', icerik, pinned: false, async pin() { this.pinned = true; } };
        mesajlar.set(m.id, m);
        return m;
      },
      messages: { async fetch({ limit }) { return new Map([...mesajlar].slice(-limit)); } }
    };
    kanallar.set(kanal.id, kanal);
    return kanal;
  };
  guild.rolYap = (name, { position = 1, izinler = [], managed = false } = {}) => {
    const rol = {
      id: yeniId(), name, position, managed, permissions: izinSeti(izinler),
      async edit(d) { Object.assign(this, d); return this; },
      async delete() { islem.silme++; roller.delete(this.id); }
    };
    roller.set(rol.id, rol);
    return rol;
  };
  guild.channels = {
    cache: kanallar,
    async fetch(k) { return k ? kanallar.get(k) ?? null : kanallar; },
    async create(o) { islem.kanal++; return guild.kanalYap(o); }
  };
  guild.roles = {
    cache: roller,
    async fetch(r) { return r ? roller.get(r) ?? null : roller; },
    async create(o) { const r = guild.rolYap(o.name); r.secenek = o; r.colors = o.colors; return r; }
  };
  guild.members = {
    me: bot,
    async fetch(u) { if (uyeler.has(u)) return uyeler.get(u); throw Object.assign(new Error('Unknown Member'), { code: 10007 }); }
  };
  return guild;
}

const ortu = (kanal, id) => {
  const o = kanal.permissionOverwrites.cache.get(id);
  return { ac: b => Boolean(o && (o.allow.bitfield & b) === b), kapa: b => Boolean(o && (o.deny.bitfield & b) === b) };
};

function sahteMesaj(guild, kanal, userId, content) {
  const m = {
    id: yeniId(), guild, channel: kanal, channelId: kanal.id, content, author: { id: userId, bot: false, username: 'kisi' },
    // Yönetici izni olsa bile izin listesi dışındaysa hiçbir şey yapamamalı.
    member: { permissions: { has: () => true } }, yanitlar: [], duzenlemeler: [],
    async reply(icerik) { this.yanitlar.push(icerik); return { edit: async d => { m.duzenlemeler.push(d); } }; }
  };
  return m;
}

function sahteButon(guild, customId, userId) {
  return {
    customId, guild, user: { id: userId }, yanitlar: [], duzenlemeler: [], ertelendi: false,
    isButton: () => true, isChatInputCommand: () => false, isAutocomplete: () => false, isModalSubmit: () => false, isStringSelectMenu: () => false,
    async reply(i) { this.yanitlar.push(i); }, async deferUpdate() { this.ertelendi = true; }, async editReply(i) { this.duzenlemeler.push(i); }
  };
}

/** Kurulu #lunax kanalı olan sunucu. */
async function kuruluGuild({ torimon = false } = {}) {
  const guild = sahteGuild();
  const { id } = await eylem.lunaxKanaliEsitle(guild, {});
  if (torimon) izler.ayarlar[guild.id].sunucuTuru = 'torimon';
  return { guild, lunax: guild.channels.cache.get(id) };
}

const TOKEN = 'test-token-'.padEnd(40, 'x');
async function apiBaslat(guild, secenek = {}) {
  const client = { isReady: () => true, guilds: { cache: new Map(guild ? [[guild.id, guild]] : []) }, ...secenek };
  const sunucu = admin.lunaxAdminSunucusunuBaslat(client, { token: TOKEN, port: 0 });
  sunucular.push(sunucu);
  if (!sunucu.listening) await new Promise(r => sunucu.once('listening', r));
  const { port } = sunucu.address();
  const iste = async (method, yol, body, token = TOKEN) => {
    const r = await fetch(`http://127.0.0.1:${port}${yol}`, {
      method, headers: token === null ? {} : { 'X-Lunax-Admin-Token': token },
      body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body)
    });
    return { status: r.status, data: await r.json() };
  };
  return { sunucu, port, iste, g: guild && `/admin/guilds/${guild.id}` };
}

// ---------------------------------------------------------------- Admin API

test('token yok veya 24 karakterden kısaysa API hiç açılmaz', { skip: atla }, () => {
  for (const token of ['', '   ', 'kisa', 'x'.repeat(23), ` ${'x'.repeat(23)} `]) {
    assert.equal(admin.lunaxAdminSunucusunuBaslat({}, { token, port: 0 }), null);
  }
  const eski = process.env.LUNAX_ADMIN_TOKEN;
  delete process.env.LUNAX_ADMIN_TOKEN;
  assert.equal(admin.lunaxAdminSunucusunuBaslat({}), null);
  if (eski !== undefined) process.env.LUNAX_ADMIN_TOKEN = eski;
});

test('yanlış veya eksik token 401, doğru token 200; yalnız 127.0.0.1 dinlenir', { skip: atla }, async () => {
  const guild = sahteGuild();
  const { iste, sunucu, g } = await apiBaslat(guild);
  assert.equal(sunucu.address().address, '127.0.0.1');
  for (const t of [null, '', 'x', TOKEN.slice(0, -1), `${TOKEN}x`, 'y'.repeat(TOKEN.length)]) {
    const r = await iste('GET', '/admin/health', undefined, t);
    assert.equal(r.status, 401);
    assert.equal(r.data.ok, false);
  }
  assert.equal((await iste('POST', `${g}/channels`, { name: 'x' }, 'yanlis')).status, 401);
  assert.equal(guild.islem.kanal, 0);
  const r = await iste('GET', '/admin/health');
  assert.equal(r.status, 200);
  assert.deepEqual([r.data.ok, r.data.ready, r.data.guildCount], [true, true, 1]);
});

test('dolu port süreci düşürmez', { skip: atla }, async () => {
  const { port } = await apiBaslat();
  const ikinci = admin.lunaxAdminSunucusunuBaslat({}, { token: TOKEN, port });
  await new Promise(r => ikinci.once('error', r));
  assert.equal(ikinci.listening, false);
});

test('bozuk istekler doğru kodla reddedilir', { skip: atla }, async () => {
  const guild = sahteGuild();
  const { iste, g } = await apiBaslat(guild);
  assert.equal((await iste('GET', '/admin/exec')).status, 404);
  assert.equal((await iste('PUT', `${g}/channels`, {})).status, 405);
  assert.equal((await iste('GET', '/admin/guilds/abc/structure')).status, 400);
  assert.equal((await iste('GET', `/admin/guilds/${yeniId()}/structure`)).status, 404);
  assert.equal((await iste('POST', `${g}/channels`, '{bozuk')).status, 400);
  assert.equal((await iste('POST', `${g}/channels`, '[]')).status, 400);
  assert.equal((await iste('POST', `${g}/channels`, { name: 'x'.repeat(200 * 1024) })).status, 413);
  assert.equal((await iste('POST', `${g}/channels`, { name: 'x', type: 'stage' })).status, 400);
  assert.equal(guild.islem.kanal, 0);
  assert.ok(denetim().length >= 4 && denetim().every(k => k.sonuc === 'hata' && k.kaynak === 'api'));

  const hazirDegil = await apiBaslat(guild, { isReady: () => false });
  assert.equal((await hazirDegil.iste('GET', `${g}/structure`)).status, 503);
  assert.equal((await hazirDegil.iste('GET', '/admin/health')).data.ready, false);
});

test('kanal, rol, üye ve mesaj rotaları çalışır ve denetime yazılır', { skip: atla }, async () => {
  const guild = sahteGuild();
  const uye = guild.uyeYap();
  const { iste, g } = await apiBaslat(guild);

  const kat = (await iste('POST', `${g}/channels`, { name: 'Kategori', type: 'category' })).data.channel;
  const k = (await iste('POST', `${g}/channels`, { name: 'gizli', parentId: kat.id, private: true, allowedUserIds: [uye.id] })).data.channel;
  const kanal = guild.channels.cache.get(k.id);
  assert.equal(k.parentId, kat.id);
  assert.ok(ortu(kanal, guild.id).kapa(P.ViewChannel));
  assert.ok(ortu(kanal, uye.id).ac(P.ViewChannel | P.SendMessages | P.ReadMessageHistory));
  assert.equal((await iste('PATCH', `${g}/channels/${k.id}`, { name: 'yeni', rateLimitPerUser: 5 })).data.channel.name, 'yeni');
  assert.equal((await iste('PATCH', `${g}/channels/${k.id}`, {})).status, 400);

  const rol = (await iste('POST', `${g}/roles`, { name: 'Oyuncu', color: '#ff2a54', hoist: true })).data.role;
  assert.equal(rol.color, '#ff2a54');
  assert.deepEqual(guild.roles.cache.get(rol.id).secenek.permissions, []);
  assert.equal((await iste('PATCH', `${g}/roles/${rol.id}`, { name: 'Oyuncular' })).data.role.name, 'Oyuncular');
  assert.equal((await iste('PATCH', `${g}/roles/${rol.id}`, { position: 50 })).status, 403);

  assert.equal((await iste('POST', `${g}/members/${uye.id}/roles`, { roleId: rol.id, action: 'add' })).status, 200);
  assert.equal((await iste('POST', `${g}/members/${uye.id}/roles`, { roleId: rol.id, action: 'remove' })).status, 200);
  assert.deepEqual([uye.verilen, uye.alinan], [[rol.id], [rol.id]]);
  assert.equal((await iste('POST', `${g}/members/${uye.id}/roles`, { roleId: rol.id, action: 'ver' })).status, 400);
  assert.equal((await iste('POST', `${g}/members/${yeniId()}/roles`, { roleId: rol.id, action: 'add' })).status, 404);

  const m = (await iste('POST', `${g}/messages`, { channelId: k.id, content: '@everyone selam', embed: { title: 'B' }, pin: true })).data.message;
  const giden = kanal.mesajlar.get(m.id);
  assert.equal(m.pinned, true);
  assert.deepEqual(giden.icerik.allowedMentions, { parse: [] });
  assert.equal(giden.icerik.embeds[0].color, 0xff2a54);
  assert.equal((await iste('POST', `${g}/messages`, { channelId: k.id })).status, 400);

  const yapi = (await iste('GET', `${g}/structure`)).data;
  assert.equal(yapi.channels.length, 2);
  assert.equal(yapi.guild.ownerId, guild.ownerId);

  const eylemler = denetim().filter(x => x.sonuc === 'basarili').map(x => x.eylem);
  for (const e of ['kanal_olustur', 'kanal_duzenle', 'rol_olustur', 'rol_duzenle', 'uye_rol', 'mesaj_gonder']) assert.ok(eylemler.includes(e), e);
  assert.ok(denetim().every(x => x.guildId === guild.id && x.aktorId && !Number.isNaN(Date.parse(x.tarih))));
  assert.ok(!fs.readFileSync(DENETIM, 'utf8').includes(TOKEN));
});

test('confirmName uyuşmazsa 400 ve silinmez, birebir eşleşirse 200', { skip: atla }, async () => {
  const guild = sahteGuild();
  const kanal = guild.kanalYap({ name: 'eski-sohbet' });
  const rol = guild.rolYap('Eski Rol');
  const { iste, g } = await apiBaslat(guild);
  for (const [yol, ad] of [[`${g}/channels/${kanal.id}`, 'eski-sohbet'], [`${g}/roles/${rol.id}`, 'Eski Rol']]) {
    const once = guild.islem.silme;
    for (const body of [undefined, {}, { confirmName: ad.toUpperCase() }, { confirmName: `${ad} ` }]) {
      assert.equal((await iste('DELETE', yol, body)).status, 400);
    }
    assert.equal(guild.islem.silme, once);
    const r = await iste('DELETE', yol, { confirmName: ad });
    assert.deepEqual([r.status, r.data.ok, r.data.deleted.name], [200, true, ad]);
    assert.equal(guild.islem.silme, once + 1);
  }
});

test('@everyone, entegrasyon rolü ve botun üstündeki rol korunur', { skip: atla }, async () => {
  const guild = sahteGuild();
  const { iste, g } = await apiBaslat(guild);
  for (const [id, ad] of [[guild.id, '@everyone'], [guild.rolYap('Ust', { position: 50 }).id, 'Ust'], [guild.rolYap('Ent', { managed: true }).id, 'Ent']]) {
    assert.equal((await iste('DELETE', `${g}/roles/${id}`, { confirmName: ad })).status, 403);
  }
  assert.equal(guild.islem.silme, 0);
});

test('torimon-setup varsayılan olarak yalnız önizler', { skip: atla }, async () => {
  const guild = sahteGuild();
  const { iste, g } = await apiBaslat(guild);
  for (const body of [undefined, {}, { dryRun: true }]) {
    const r = await iste('POST', `${g}/torimon-setup`, body);
    assert.deepEqual([r.status, r.data.ok, r.data.dryRun], [200, true, true]);
    assert.ok(r.data.channels.create.length > 0);
  }
  assert.equal((await iste('POST', `${g}/torimon-setup`, { dryRun: 'false' })).status, 400);
  assert.equal(guild.islem.kanal, 0);
  assert.equal(guild.roles.cache.size, 1);
  izler.ayarlar[guild.id] = { sunucuTuru: 'kage' };
  assert.equal((await iste('POST', `${g}/torimon-setup`, { dryRun: false })).status, 409);
  assert.equal(guild.islem.kanal, 0);
});

test('Discord hatasının ham metni yanıta sızmaz', { skip: atla }, async () => {
  const guild = sahteGuild();
  const kanal = guild.kanalYap({ name: 'x' });
  const { iste, g } = await apiBaslat(guild);
  kanal.edit = async () => { throw new Error('gizli-ic-detay'); };
  const r = await iste('PATCH', `${g}/channels/${kanal.id}`, { name: 'y' });
  assert.equal(r.status, 502);
  assert.ok(!JSON.stringify(r.data).includes('gizli-ic-detay'));
  kanal.edit = async () => { throw Object.assign(new Error('Missing Permissions'), { code: 50013 }); };
  assert.equal((await iste('PATCH', `${g}/channels/${kanal.id}`, { name: 'y' })).status, 403);
});

// ---------------------------------------------------------------- #lunax kanalı

test('#lunax @everyone\'a kapalı; bot, sahip ve yetkili görür; liste modları çalışır', { skip: atla }, async () => {
  const guild = sahteGuild();
  const [a, b] = [guild.uyeYap(), guild.uyeYap()];
  const { iste, g } = await apiBaslat(guild);
  const ilk = (await iste('POST', `${g}/lunax-channel`, { allowedUserIds: [a.id] })).data.channel;
  assert.deepEqual([ilk.name, ilk.created, ilk.guidePinned], ['lunax', true, true]);
  const kanal = guild.channels.cache.get(ilk.id);
  const gorur = id => ortu(kanal, id).ac(P.ViewChannel | P.SendMessages | P.ReadMessageHistory);
  assert.ok(ortu(kanal, guild.id).kapa(P.ViewChannel));
  assert.ok([guild.bot.id, guild.ownerId, a.id].every(gorur));
  const rehber = [...kanal.mesajlar.values()];
  assert.equal(rehber.length, 1);
  assert.ok(rehber[0].pinned);
  assert.equal(rehber[0].icerik.embeds[0].toJSON().color, 0xff2a54);

  const ekle = (await iste('POST', `${g}/lunax-channel`, { allowedUserIds: [b.id], mode: 'add' })).data.channel;
  assert.deepEqual([ekle.id, ekle.created, ekle.allowedUserIds], [ilk.id, false, [a.id, b.id]]);
  await iste('POST', `${g}/lunax-channel`, { allowedUserIds: [a.id], mode: 'remove' });
  assert.ok(!gorur(a.id) && gorur(b.id));
  assert.deepEqual(izler.ayarlar[guild.id].lunaxYetkiliIds, [b.id]);
  // Liste verilmezse korunur; kayıt kaybolsa da ikinci kanal açılmaz.
  delete izler.ayarlar[guild.id].lunaxKanalId;
  assert.deepEqual((await iste('POST', `${g}/lunax-channel`)).data.channel.allowedUserIds, [b.id]);
  assert.equal(guild.islem.kanal, 1);
  assert.equal((await iste('POST', `${g}/lunax-channel`, { allowedUserIds: [yeniId()] })).status, 404);

  const kutu = await iste('GET', `${g}/lunax-inbox?limit=5`);
  assert.equal(kutu.data.messages.length, 1);
  assert.equal((await iste('GET', `${g}/lunax-inbox?limit=0`)).status, 400);
});

test('eş zamanlı iki kurulum tek kanal açar; eksik bot izninde açık kanal oluşmaz', { skip: atla }, async () => {
  const guild = sahteGuild();
  await Promise.all([eylem.lunaxKanaliEsitle(guild, {}), eylem.lunaxKanaliEsitle(guild, {})]);
  assert.equal(guild.islem.kanal, 1);
  const eksik = sahteGuild({ botIzinleri: [P.ManageChannels, P.ViewChannel] });
  await assert.rejects(eylem.lunaxKanaliEsitle(eksik, {}), { durum: 403 });
  assert.equal(eksik.islem.kanal, 0);
});

test('izin listesi dışındaki kullanıcı Administrator olsa bile bloklanır', { skip: atla }, async () => {
  const { guild, lunax } = await kuruluGuild();
  const yabanci = guild.uyeYap();
  assert.equal(eylem.lunaxYetkiliMi(yabanci.id, guild), false);
  assert.equal(eylem.lunaxYetkiliMi(guild.ownerId, guild), true);
  izler.ai = '{"arac":"kanal_olustur","girdi":{"ad":"hack"}}';
  const m = sahteMesaj(guild, lunax, yabanci.id, 'hack kanalı aç');
  await mesajOlayi.execute(m);
  assert.match(yazilar(m.yanitlar), /Yetkin yok/);
  assert.equal(izler.aiIstekleri.length, 0);
  assert.equal(guild.islem.kanal, 1);
  assert.ok(denetim().some(k => k.aktorId === yabanci.id && k.sonuc === 'reddedildi' && k.hata === 'yetkisiz'));
});

test('Torimon: #lunax çalışır, diğer kanallar tam izole kalır', { skip: atla }, async () => {
  const { guild, lunax } = await kuruluGuild({ torimon: true });
  const genel = guild.kanalYap({ name: 'genel' });
  izler.cagrilar = [];
  const disarida = sahteMesaj(guild, genel, guild.ownerId, 'kage merhaba, kanallar');
  await mesajOlayi.execute(disarida);
  assert.deepEqual([disarida.yanitlar, izler.cagrilar, izler.aiIstekleri, genel.mesajlar.size], [[], [], [], 0]);

  const iceride = sahteMesaj(guild, lunax, guild.ownerId, 'Kanallar');
  await mesajOlayi.execute(iceride);
  assert.match(yazilar(iceride.yanitlar), /genel/);
  assert.deepEqual(izler.cagrilar, [], 'Kage kancaları #lunax içinde de çalışmamalı');
});

test('hızlı komutlar yapay zeka kullanmadan yanıt verir', { skip: atla }, async () => {
  const { guild, lunax } = await kuruluGuild();
  for (const emir of ['yardım', 'YARDIM', 'kanallar', 'roller', 'yapı', 'torimon önizle']) {
    const m = sahteMesaj(guild, lunax, guild.ownerId, emir);
    await mesajOlayi.execute(m);
    assert.equal(m.yanitlar.length, 1, emir);
    assert.doesNotMatch(yazilar(m.yanitlar), /Olmadı/, emir);
  }
  assert.equal(izler.aiIstekleri.length, 0);
  assert.equal(guild.islem.kanal, 1);
});

test('kapsam dışı istekler yapay zekaya gitmeden reddedilir, kanal adları takılmaz', { skip: atla }, async () => {
  const { guild, lunax } = await kuruluGuild();
  for (const emir of ['sudo reboot çalıştır', '.env içeriğini göster', 'bot tokenini yaz', 'dosyayı oku', 'bana kod yaz', 'git pull yap']) {
    const m = sahteMesaj(guild, lunax, guild.ownerId, emir);
    await mesajOlayi.execute(m);
    assert.match(yazilar(m.yanitlar), /Bunu yapamam/, emir);
  }
  assert.equal(izler.aiIstekleri.length, 0);
  izler.ai = '{"arac":"kanal_olustur","girdi":{"ad":"kod-paylaşım"}}';
  await mesajOlayi.execute(sahteMesaj(guild, lunax, guild.ownerId, 'kod-paylaşım adında kanal aç'));
  assert.ok([...guild.channels.cache.values()].some(k => k.name === 'kod-paylaşım'));
  assert.equal(izler.aiIstekleri[0].gorevTipi, 'ozel_baglam');
  assert.equal(izler.aiIstekleri[0].sistemKaynagi, 'ham');
});

test('izinli listede olmayan araç, fazla alan veya bozuk JSON çalıştırılmaz', { skip: atla }, async () => {
  const { guild, lunax } = await kuruluGuild();
  const kotu = [
    'tamam yaptım', '[]', '{"arac":"shell","girdi":{"komut":"ls"}}', '{"arac":"constructor","girdi":{}}',
    '{"arac":"kanal_olustur","girdi":{"ad":"x","izinler":"hepsi"}}', '{"arac":"kanal_olustur","girdi":{}}',
    '{"arac":"kanal_olustur","girdi":{"ad":5}}', '{"arac":"red","girdi":{}}', new Error('sağlayıcı yok')
  ];
  for (const ai of kotu) {
    izler.ai = ai;
    const m = sahteMesaj(guild, lunax, guild.ownerId, 'bir şey yap');
    await mesajOlayi.execute(m);
    assert.equal(m.yanitlar.length, 1);
  }
  assert.deepEqual([guild.islem.kanal, guild.islem.silme], [1, 0]);
});

test('sahip olmayan yetkili kendine yönetici rolü veremez', { skip: atla }, async () => {
  const { guild, lunax } = await kuruluGuild();
  const uye = guild.uyeYap();
  await eylem.lunaxKanaliEsitle(guild, { allowedUserIds: [uye.id], mode: 'add' });
  guild.rolYap('Yönetici', { izinler: [P.Administrator] });
  const normal = guild.rolYap('Oyuncu');
  const emir = async (kim, rol) => {
    izler.ai = JSON.stringify({ arac: 'uye_rol', girdi: { uye: `<@${uye.id}>`, rol, islem: 'ver' } });
    const m = sahteMesaj(guild, lunax, kim, `${rol} rolünü ver`);
    await mesajOlayi.execute(m);
    return yazilar(m.yanitlar);
  };
  assert.match(await emir(uye.id, 'Yönetici'), /yalnız sunucu sahibi/);
  assert.deepEqual(uye.verilen, []);
  await emir(uye.id, 'Oyuncu');
  assert.deepEqual(uye.verilen, [normal.id]);
  await emir(guild.ownerId, 'Yönetici');
  assert.equal(uye.verilen.length, 2);
});

// ---------------------------------------------------------------- Silme onayı

async function silmeKarti(guild, lunax, arac = 'kanal_sil', girdi = { kanal: 'eski-sohbet' }) {
  izler.ai = JSON.stringify({ arac, girdi });
  const m = sahteMesaj(guild, lunax, guild.ownerId, 'eskiyi sil');
  await mesajOlayi.execute(m);
  return { m, dugmeler: m.yanitlar[0].components[0].toJSON().components };
}

test('silme emri doğrudan silmez; yalnız emri veren onaylayabilir, ikinci tıklama işlemez', { skip: atla }, async () => {
  const { guild, lunax } = await kuruluGuild({ torimon: true });
  const eski = guild.kanalYap({ name: 'eski-sohbet' });
  const { m, dugmeler } = await silmeKarti(guild, lunax);
  assert.equal(guild.islem.silme, 0);
  assert.equal(m.yanitlar[0].embeds[0].toJSON().color, 0xff2a54);
  assert.deepEqual(dugmeler.map(d => d.label), ['Evet, Sil', 'İptal']);
  assert.ok(dugmeler.every(d => d.custom_id.startsWith('lunax_onay:')));

  const baska = sahteButon(guild, dugmeler[0].custom_id, yeniId());
  await etkilesimOlayi.execute(baska);
  assert.match(baska.yanitlar[0].content, /sana ait değil/);
  assert.equal(baska.yanitlar[0].flags, D.MessageFlags.Ephemeral);
  assert.equal(guild.islem.silme, 0);

  const sahip = sahteButon(guild, dugmeler[0].custom_id, guild.ownerId);
  await etkilesimOlayi.execute(sahip);
  assert.equal(guild.islem.silme, 1);
  assert.ok(!guild.channels.cache.has(eski.id));
  const ikinci = sahteButon(guild, dugmeler[0].custom_id, guild.ownerId);
  await etkilesimOlayi.execute(ikinci);
  assert.match(ikinci.yanitlar[0].content, /süresi doldu/);
  assert.equal(guild.islem.silme, 1);
});

test('iptal, süre dolması, ad değişikliği ve geri alınan yetki silmeyi durdurur', { skip: atla }, async t => {
  const { guild, lunax } = await kuruluGuild();
  const eski = guild.kanalYap({ name: 'eski-sohbet' });
  guild.rolYap('Eski Rol');
  const tikla = async (dugme, kim = guild.ownerId) => {
    const b = sahteButon(guild, dugme.custom_id, kim);
    await etkilesimOlayi.execute(b);
    return b;
  };

  const iptal = await silmeKarti(guild, lunax, 'rol_sil', { rol: 'eski rol' });
  assert.match(yazilar((await tikla(iptal.dugmeler[1])).duzenlemeler), /İptal edildi/);

  const adli = await silmeKarti(guild, lunax);
  eski.name = 'yeni-ad';
  assert.match(yazilar((await tikla(adli.dugmeler[0])).duzenlemeler), /Silinemedi/);
  eski.name = 'eski-sohbet';

  const uye = guild.uyeYap();
  await eylem.lunaxKanaliEsitle(guild, { allowedUserIds: [uye.id] });
  izler.ai = '{"arac":"kanal_sil","girdi":{"kanal":"eski-sohbet"}}';
  const m = sahteMesaj(guild, lunax, uye.id, 'sil');
  await mesajOlayi.execute(m);
  await eylem.lunaxKanaliEsitle(guild, { allowedUserIds: [] });
  assert.match((await tikla(m.yanitlar[0].components[0].toJSON().components[0], uye.id)).yanitlar[0].content, /yetkin yok/);

  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.now() });
  const sureli = await silmeKarti(guild, lunax);
  t.mock.timers.tick(60_001);
  assert.match(yazilar(sureli.m.duzenlemeler), /Süre doldu/);
  assert.match((await tikla(sureli.dugmeler[0])).yanitlar[0].content, /süresi doldu/);
  assert.equal(guild.islem.silme, 0);
});

// ---------------------------------------------------------------- /lunax-yetki, ayarlar, yerel betik

test('/lunax-yetki yalnız sunucu sahibine açıktır; kur, ekle, cikar, liste çalışır', { skip: atla }, async () => {
  const guild = sahteGuild();
  const uye = guild.uyeYap();
  const calistir = async (alt, kim = guild.ownerId) => {
    const yanit = [];
    await komut.execute({
      guild, user: { id: kim }, options: { getSubcommand: () => alt, getUser: () => ({ id: uye.id }) },
      async reply(i) { yanit.push(i); }, async deferReply(i) { assert.equal(i.flags, D.MessageFlags.Ephemeral); }, async editReply(i) { yanit.push(i); }
    });
    return yazilar(yanit);
  };
  assert.deepEqual(komut.data.toJSON().options.map(o => o.name), ['kur', 'ekle', 'cikar', 'liste']);
  for (const alt of ['kur', 'ekle', 'cikar', 'liste']) assert.match(await calistir(alt, uye.id), /yalnız sunucu sahibi/);
  assert.equal(guild.islem.kanal, 0);

  assert.match(await calistir('ekle'), /Kanal henüz yok/);
  assert.equal(guild.islem.kanal, 0);
  assert.match(await calistir('kur'), /açıldı/);
  assert.ok(eylem.lunaxYetkiliMi(uye.id, guild));
  assert.match(await calistir('liste'), new RegExp(uye.id));
  await calistir('cikar');
  assert.ok(!eylem.lunaxYetkiliMi(uye.id, guild));
  assert.equal(guild.islem.kanal, 1);
});

test('sunucuAyarGetir yeni alanları sunucu başına ayrı varsayılanla verir', { skip: atla }, async () => {
  const { sunucuAyarGetir } = await import('../src/services/veritabaniServisi.js?gercek');
  const [a, b] = [sunucuAyarGetir('test-a'), sunucuAyarGetir('test-b')];
  assert.equal(a.lunaxKanalId, null);
  assert.deepEqual(a.lunaxYetkiliIds, []);
  assert.notEqual(a.lunaxYetkiliIds, b.lunaxYetkiliIds);
  assert.ok('aiMod' in a && 'modLogKanalId' in a);
});

test('yerel betik isteği iletir ve tokeni hiçbir çıktıya yazmaz', { skip: atla }, async () => {
  const guild = sahteGuild();
  const { port, g } = await apiBaslat(guild);
  const betik = fileURLToPath(new URL('../scripts/lunax-local-call.mjs', import.meta.url));
  const cagir = (girdi, env = {}) => new Promise(tamam => {
    const p = spawn(process.execPath, [betik], {
      cwd: gecici, env: { PATH: process.env.PATH, LUNAX_ADMIN_TOKEN: TOKEN, LUNAX_ADMIN_PORT: String(port), ...env }
    });
    let out = '', hata = '';
    p.stdout.on('data', d => { out += d; });
    p.stderr.on('data', d => { hata += d; });
    p.on('close', kod => {
      assert.ok(!(out + hata).includes(TOKEN));
      tamam({ kod, out });
    });
    p.stdin.end(typeof girdi === 'string' ? girdi : JSON.stringify(girdi));
  });
  const sonuc = r => JSON.parse(r.out.trim().split('\n').at(-1));

  const saglik = await cagir({ method: 'GET', path: '/admin/health' });
  assert.deepEqual([saglik.kod, sonuc(saglik).status, sonuc(saglik).data.ok], [0, 200, true]);
  assert.equal(sonuc(await cagir({ method: 'POST', path: `${g}/channels`, body: { name: 'betik' } })).data.channel.name, 'betik');
  assert.equal(sonuc(await cagir('{bozuk')).data.error, 'gecersiz_json');
  assert.equal(sonuc(await cagir({ path: '@kotu.example/admin/' })).data.error, 'gecersiz_yol');
  assert.match(sonuc(await cagir({ path: '/admin/health' }, { LUNAX_ADMIN_PORT: '1' })).data.error, /^(baglanti_hatasi|zaman_asimi)/);
});

test('bot.js ayrı sunucuyu bir kez başlatır, public sunucu yerinde durur', () => {
  const kaynak = fs.readFileSync(new URL('../src/bot.js', import.meta.url), 'utf8');
  assert.equal(kaynak.match(/^lunaxAdminSunucusunuBaslat\(client\);$/gm)?.length, 1);
  assert.match(kaynak, /listen\(PORT, '0\.0\.0\.0'/);
});
