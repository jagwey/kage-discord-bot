import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

const readyURL = new URL('../src/events/ready.js', import.meta.url).href;
const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (context.parentURL === readyURL) {
      if (specifier === 'discord.js') {
        return { url: 'data:text/javascript,export const Events = { ClientReady: "clientReady" }; export const ActivityType = {};', shortCircuit: true };
      }
      if (specifier.startsWith('../services/')) {
        const name = specifier.split('/').at(-1).replace('.js', '');
        const exportName = name === 'kageDevServisi' ? 'kageDevKontrolEtVeDuyur'
          : name === 'kageHafizaServisi' ? 'hafizaServisiniBaslat' : name + 'niBaslat';
        return { url: 'data:text/javascript,' + encodeURIComponent(`export function ${exportName}() {}`), shortCircuit: true };
      }
    }
    return nextResolve(specifier, context);
  }
});
const { komutlariEslestir } = await import(readyURL);
hooks.deregister();

const kage = { id: 'kage', name: 'Kage 95' };
const torimon = { id: 'torimon', name: 'Torimon' };
const komutlar = [{ name: 'torimon-kurulum' }];

function kur(t, sunucular, guildId, hatalar = new Map()) {
  const onceki = process.env.GUILD_ID;
  if (guildId === undefined) delete process.env.GUILD_ID;
  else process.env.GUILD_ID = guildId;
  t.after(() => {
    if (onceki === undefined) delete process.env.GUILD_ID;
    else process.env.GUILD_ID = onceki;
  });

  t.mock.method(console, 'log', () => {});
  const warn = t.mock.method(console, 'warn', () => {});
  const error = t.mock.method(console, 'error', () => {});
  const set = t.mock.fn(async (_, id) => {
    if (hatalar.has(id)) throw hatalar.get(id);
  });
  const client = {
    guilds: { cache: new Map(sunucular.map(guild => [guild.id, guild])) },
    commands: komutlar.map(komut => ({ data: { toJSON: () => komut } })),
    application: { commands: { set } }
  };
  return {
    calistir: () => komutlariEslestir(client),
    cagrilar: () => set.mock.calls.map(call => call.arguments),
    warn,
    error
  };
}

test('tek sunucuda komutları yalnız o sunucuya yükler', async t => {
  const test = kur(t, [kage]);
  await test.calistir();
  assert.deepEqual(test.cagrilar(), [[komutlar, kage.id]]);
});

test('GUILD_ID ayarlı olsa da Kage 95 ve Torimon sunucularına yükler', async t => {
  const test = kur(t, [kage, torimon], ' kage ');
  await test.calistir();
  assert.deepEqual(test.cagrilar(), [[komutlar, kage.id], [komutlar, torimon.id]]);
  assert.equal(test.warn.mock.callCount(), 0);
});

test('GUILD_ID cache içinde yoksa uyarır ve bağlı sunuculara yükler', async t => {
  const test = kur(t, [kage, torimon], 'eksik');
  await test.calistir();
  assert.deepEqual(test.cagrilar(), [[komutlar, kage.id], [komutlar, torimon.id]]);
  assert.equal(test.warn.mock.callCount(), 1);
  assert.match(test.warn.mock.calls[0].arguments[0], /GUILD_ID=eksik/);
});

test('bir sunucuda hata olursa diğerine yüklemeye devam eder', async t => {
  const test = kur(t, [kage, torimon], undefined, new Map([[kage.id, new Error('Kage hatası')]]));
  await test.calistir();
  assert.deepEqual(test.cagrilar(), [[komutlar, kage.id], [komutlar, torimon.id]]);
  assert.equal(test.error.mock.callCount(), 1);
});

test('tüm yüklemeler başarısızsa ilk hatayı fırlatır', async t => {
  const ilkHata = new Error('Kage hatası');
  const hatalar = new Map([[kage.id, ilkHata], [torimon.id, new Error('Torimon hatası')]]);
  const test = kur(t, [kage, torimon], undefined, hatalar);
  await assert.rejects(test.calistir(), hata => hata === ilkHata);
  assert.deepEqual(test.cagrilar(), [[komutlar, kage.id], [komutlar, torimon.id]]);
  assert.equal(test.error.mock.callCount(), 2);
});

test('11 sunucuda komutları global olarak yükler', async t => {
  const sunucular = Array.from({ length: 11 }, (_, id) => ({ id: String(id), name: String(id) }));
  const test = kur(t, sunucular, '0');
  await test.calistir();
  assert.deepEqual(test.cagrilar(), [[komutlar]]);
});

test('bağlı sunucu yoksa uyarır ve yükleme çağrısı yapmaz', async t => {
  const test = kur(t, [], 'kage');
  await test.calistir();
  assert.deepEqual(test.cagrilar(), []);
  assert.equal(test.warn.mock.callCount(), 1);
});
