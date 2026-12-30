import { MessageFlags, PermissionFlagsBits, SlashCommandBuilder } from 'discord.js';
import { torimonEmbed } from '../config/torimonTema.js';
import { denetimLogla, hatayiCevir, LUNAX_RENK, lunaxKanaliEsitle } from '../services/lunaxEylemServisi.js';
import { sunucuAyarGetir } from '../services/veritabaniServisi.js';

export const data = new SlashCommandBuilder()
  .setName('lunax-yetki')
  .setDescription('Özel #lunax yönetim kanalını ve yetkililerini yönetir (yalnız sunucu sahibi).')
  .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
  .setDMPermission(false)
  .addSubcommand(s => s.setName('kur').setDescription('Özel #lunax kanalını aç veya izinlerini eşitle'))
  .addSubcommand(s => s
    .setName('ekle')
    .setDescription('Bir üyeye #lunax yetkisi ver')
    .addUserOption(o => o.setName('uye').setDescription('Yetki verilecek üye').setRequired(true)))
  .addSubcommand(s => s
    .setName('cikar')
    .setDescription('Bir üyenin #lunax yetkisini al')
    .addUserOption(o => o.setName('uye').setDescription('Yetkisi alınacak üye').setRequired(true)))
  .addSubcommand(s => s.setName('liste').setDescription('Yetkilileri ve kanalı göster'));

const kart = (baslik, aciklama) => ({
  embeds: [torimonEmbed({ renk: LUNAX_RENK, baslik, aciklama, altMetin: 'Lunax Red Moon' })], allowedMentions: { parse: [] }
});

export async function execute(interaction) {
  const { guild, user } = interaction;
  const alt = interaction.options.getSubcommand();
  if (!guild || guild.ownerId !== user.id) {
    if (guild) {
      denetimLogla({ kaynak: 'kanal', aktorId: user.id, guildId: guild.id, eylem: `lunax_yetki_${alt}`, sonuc: 'reddedildi', hata: 'sahip_degil' });
    }
    return interaction.reply({ content: 'Bu komutu yalnız sunucu sahibi kullanabilir.', flags: MessageFlags.Ephemeral });
  }

  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const ctx = { kaynak: 'kanal', aktorId: user.id };
  try {
    if (alt === 'liste') {
      const ayar = sunucuAyarGetir(guild.id);
      const kisiler = [`<@${guild.ownerId}> (sunucu sahibi)`, ...(ayar.lunaxYetkiliIds ?? []).map(id => `<@${id}>`)];
      const kanal = ayar.lunaxKanalId ? `<#${ayar.lunaxKanalId}>` : 'Kurulmamış. `/lunax-yetki kur` ile aç.';
      return await interaction.editReply(kart('Lunax yetkilileri', `**Kanal:** ${kanal}\n\n${kisiler.map(k => `• ${k}`).join('\n')}`));
    }
    if (alt === 'kur') {
      const k = await lunaxKanaliEsitle(guild, {}, ctx);
      return await interaction.editReply(kart('Lunax kanalı hazır', `<#${k.id}> ${k.created ? 'açıldı' : 'izinleri eşitlendi'}.${k.guidePinned === false ? '\n⚠️ Rehber mesajı sabitlenemedi.' : ''}`));
    }

    const uye = interaction.options.getUser('uye', true);
    if (uye.id === guild.ownerId) return await interaction.editReply(kart('Değişiklik yok', 'Sunucu sahibi her zaman yetkilidir.'));
    const ekle = alt === 'ekle';
    // Kanal yokken yalnız liste değişir; kanalı açmak `kur` komutunun işidir.
    const k = await lunaxKanaliEsitle(guild, { mode: ekle ? 'add' : 'remove', allowedUserIds: [uye.id] }, ctx, { olustur: false });
    const kanalNotu = k.id ? '' : '\nKanal henüz yok: `/lunax-yetki kur` ile aç.';
    return await interaction.editReply(kart(ekle ? 'Yetki verildi' : 'Yetki alındı', `<@${uye.id}> ${ekle ? 'artık #lunax kanalını kullanabilir' : 'artık #lunax kanalını kullanamaz'}.${kanalNotu}`));
  } catch (err) {
    return interaction.editReply(kart('Olmadı', hatayiCevir(err).message)).catch(() => null);
  }
}
