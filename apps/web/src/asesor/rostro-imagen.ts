import { FRAME } from '@ventanilla/core';

/** Imágenes que entran y salen de la consola. */

const LIMIT = 1_500_000;

/** Llena el cuadro recortando lo que sobre a los lados. */
function draw(img: ImageBitmap, width: number, height: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = width;
  c.height = height;
  const k = Math.max(width / img.width, height / img.height);
  c.getContext('2d')!.drawImage(img, (width - img.width * k) / 2, (height - img.height * k) / 2, img.width * k, img.height * k);
  return c;
}
const encode = (c: HTMLCanvasElement, type: string, quality?: number) => new Promise<Blob | null>((r) => c.toBlob(r, type, quality));

/** Safari contesta con un PNG cuando se le pide WebP. */
export const savesWebp = async (): Promise<boolean> => (await encode(Object.assign(document.createElement('canvas'), { width: 1, height: 1 }), 'image/webp'))?.type === 'image/webp';

/** Deja un retrato traído de afuera en 9:16 y por debajo del límite del servidor. */
export async function readPortrait(file: Blob): Promise<Blob> {
  const img = await createImageBitmap(file).catch(() => { throw new Error('Ese archivo no es una imagen que se pueda abrir. Use PNG, JPG o WebP.'); });
  try {
    if (Math.abs(img.width / img.height - FRAME.width / FRAME.height) > 0.03) throw new Error(`El retrato tiene que ser vertical, de ${FRAME.aspect}, como la pantalla del tótem.`);
    if (img.height < FRAME.height * 0.75) throw new Error(`La imagen es muy pequeña. Tiene que medir al menos ${FRAME.width} × ${FRAME.height}.`);
    // Un WebP se convierte: a Higgsfield se le manda JPG o PNG.
    if (file.size <= LIMIT && /^image\/(png|jpeg)$/.test(file.type)) return file;
    const height = Math.min(img.height, 1920);
    const c = draw(img, Math.round((height * FRAME.width) / FRAME.height), height);
    for (const q of [0.92, 0.84, 0.74]) {
      const b = await encode(c, 'image/jpeg', q);
      if (b && b.size <= LIMIT) return b;
    }
    throw new Error('La imagen pesa demasiado. Guárdela en JPG e intente otra vez.');
  } finally {
    img.close();
  }
}

/** Baja una imagen en PNG: es la que cualquier página acepta, y editarla no la desgasta. */
export async function download(image: Blob, name: string): Promise<void> {
  const img = await createImageBitmap(image);
  const png = image.type === 'image/png' ? image : await encode(draw(img, img.width, img.height), 'image/png');
  img.close();
  const a = document.createElement('a');
  a.href = URL.createObjectURL(png ?? image);
  a.download = `${name}.png`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
}
