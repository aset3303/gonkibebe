// Сжимает картинки из Higgsfield в лёгкий WebP для телефонов и проектора.
import sharp from 'sharp';
const d = 'public/img/';
const jobs = [
  ['goat-pink-cut.png', 'goat-pink.webp', 560, true],
  ['goat-blue-cut.png', 'goat-blue.webp', 560, true],
  ['trophy-cut.png', 'trophy.webp', 480, true],
  ['meadow-raw.png', 'meadow.webp', 1920, false],
];
for (const [src, out, w, trim] of jobs) {
  let img = sharp(d + src);
  if (trim) img = img.trim({ threshold: 5 });
  const info = await img.resize({ width: w, withoutEnlargement: true }).webp({ quality: trim ? 86 : 78, alphaQuality: 90 }).toFile(d + out);
  console.log(out, info.width + 'x' + info.height, Math.round(info.size / 1024) + ' KB');
}
