/**
 * アイコン画像を PWA 用にリサイズするスクリプト
 *
 * 使い方:
 *   1. client/public/icon.svg を編集
 *   2. node scripts/generate-icons.mjs
 */
import sharp from 'sharp';

const src = 'public/icon.svg';

const sizes = [
  { size: 192, name: 'public/icon-192.png' },
  { size: 512, name: 'public/icon-512.png' },
];

for (const { size, name } of sizes) {
  await sharp(src)
    .resize(size, size, { fit: 'contain' })
    .png()
    .toFile(name);
  console.log(`Generated ${name} (${size}x${size})`);
}

console.log('Done!');
