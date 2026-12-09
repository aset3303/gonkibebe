// Сжимает картинки из Higgsfield в лёгкий WebP для телефонов и проектора.
// Обрабатывает только те исходники (*.png), что лежат в public/img.
import sharp from 'sharp';
import { existsSync } from 'node:fs';
const d = 'public/img/';
const jobs = [
  ['goat-pink-cut.png', 'goat-pink.webp', 560],
  ['goat-blue-cut.png', 'goat-blue.webp', 560],
  ['trophy-cut.png', 'trophy.webp', 480],
  ['hay-cut.png', 'hay.webp', 420],
  ['bush-cut.png', 'bush.webp', 420],
  ['fans-cut.png', 'fans.webp', 520],
];
for (const [src, out, w] of jobs) {
  if (!existsSync(d + src)) continue;
  const info = await sharp(d + src).trim({ threshold: 5 }).resize({ width: w, withoutEnlargement: true })
    .webp({ quality: 86, alphaQuality: 90 }).toFile(d + out);
  console.log(out, info.width + 'x' + info.height, Math.round(info.size / 1024) + ' KB');
}
// Бесшовное небо: луг + его зеркальная копия, повторяется по горизонтали без стыка
if (existsSync(d + 'meadow.webp')) {
  const img = sharp(d + 'meadow.webp');
  const { width, height } = await img.metadata();
  const flipped = await sharp(d + 'meadow.webp').flop().toBuffer();
  const info = await sharp({ create: { width: width * 2, height, channels: 3, background: '#88ccff' } })
    .composite([{ input: d + 'meadow.webp', left: 0, top: 0 }, { input: flipped, left: width, top: 0 }])
    .webp({ quality: 76 }).toFile(d + 'sky-tile.webp');
  console.log('sky-tile.webp', info.width + 'x' + info.height, Math.round(info.size / 1024) + ' KB');
}
