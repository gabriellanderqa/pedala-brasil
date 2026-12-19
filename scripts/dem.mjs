// Leitura de elevação a partir dos Terrain Tiles da AWS (formato "terrarium", fontes SRTM/ETOPO etc.).
import { PNG } from 'pngjs';

const cache = new Map();
const lon2x = (lon, z) => ((lon + 180) / 360) * 2 ** z;
const lat2y = (lat, z) => {
  const r = (lat * Math.PI) / 180;
  return ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * 2 ** z;
};

async function tile(z, x, y) {
  const key = `${z}/${x}/${y}`;
  if (!cache.has(key)) {
    cache.set(key, (async () => {
      const res = await fetch(`https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${key}.png`);
      if (!res.ok) throw new Error(`tile ${key}: ${res.status}`);
      const png = PNG.sync.read(Buffer.from(await res.arrayBuffer()));
      const h = new Float32Array(256 * 256);
      for (let i = 0; i < h.length; i++) {
        const d = png.data;
        h[i] = d[i * 4] * 256 + d[i * 4 + 1] + d[i * 4 + 2] / 256 - 32768;
      }
      return h;
    })());
  }
  return cache.get(key);
}

/** Elevação (m) com interpolação bilinear. */
export async function elevation(lat, lon, z = 13) {
  const fx = lon2x(lon, z) * 256 - 0.5;
  const fy = lat2y(lat, z) * 256 - 0.5;
  const x0 = Math.floor(fx), y0 = Math.floor(fy);
  const px = async (x, y) => {
    const t = await tile(z, Math.floor(x / 256), Math.floor(y / 256));
    return t[(((y % 256) + 256) % 256) * 256 + (((x % 256) + 256) % 256)];
  };
  const [a, b, c, d] = await Promise.all([px(x0, y0), px(x0 + 1, y0), px(x0, y0 + 1), px(x0 + 1, y0 + 1)]);
  const tx = fx - x0, ty = fy - y0;
  return (a * (1 - tx) + b * tx) * (1 - ty) + (c * (1 - tx) + d * tx) * ty;
}
