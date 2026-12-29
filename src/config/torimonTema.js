import { EmbedBuilder } from 'discord.js';

/** Torimon / THE ROOM REMEMBERS sunucusunun teması. Kage temasından (tema.js) bilerek bağımsızdır. */
export const TORIMON_TEMA = {
  RENKLER: {
    KIZIL: 0x9e2a3b,
    MOR: 0x3a2847,
    GECE: 0x0e0c0c,
    ALTIN: 0xd4a359
  },
  ROL_RENKLERI: {
    FOUNDER: 0x9e2a3b,
    BUG_HUNTER: 0xd4a359,
    BETA_TESTER: 0xb8324a,
    MEMBER: 0x8b7685
  },
  ALT_METIN: 'THE ROOM REMEMBERS • Torimon'
};

/** Canlı ve doğrulanmış bağlantılar. Beta linkleri `/torimon-kurulum` seçenekleriyle değiştirilebilir. */
export const TORIMON_VARSAYILAN_LINKLER = Object.freeze({
  grup: 'https://groups.google.com/g/torimon-testers',
  optIn: 'https://play.google.com/apps/testing/com.torimon.theroomremembers',
  store: 'https://play.google.com/store/apps/details?id=com.torimon.theroomremembers',
  web: 'https://jagwey.github.io/THE-ROOM-REMEMBERS-release/',
  gizlilik: 'https://jagwey.github.io/THE-ROOM-REMEMBERS-release/privacy.html',
  eposta: 'torimon.dev@gmail.com'
});

/**
 * Torimon görünümünde embed üretir. Seçenek adları `kageEmbed` ile aynıdır.
 * @param {{renk?: number, baslik?: string, aciklama?: string, resim?: string, thumbnail?: string,
 *   url?: string, alanlar?: Array, altMetin?: string, altIkon?: string}} secenekler
 */
export function torimonEmbed(secenekler = {}) {
  const embed = new EmbedBuilder().setColor(secenekler.renk ?? TORIMON_TEMA.RENKLER.KIZIL);

  if (secenekler.baslik) embed.setTitle(secenekler.baslik);
  if (secenekler.aciklama) embed.setDescription(secenekler.aciklama);
  if (secenekler.resim) embed.setImage(secenekler.resim);
  if (secenekler.thumbnail) embed.setThumbnail(secenekler.thumbnail);
  if (secenekler.url) embed.setURL(secenekler.url);
  if (Array.isArray(secenekler.alanlar) && secenekler.alanlar.length) embed.addFields(secenekler.alanlar);

  const alt = { text: secenekler.altMetin || TORIMON_TEMA.ALT_METIN };
  if (secenekler.altIkon) alt.iconURL = secenekler.altIkon;
  return embed.setFooter(alt);
}
