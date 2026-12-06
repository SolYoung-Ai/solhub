/**
 * 图片在本机压缩后再上传的公用函数。
 *
 * 为什么要压：提交页 / 编辑产品都允许多 MB 的手机截图，原样转 data URL 会
 * 让请求体膨胀到几 MB（后端也会因此拒收）。这里统一压到 256px 边长，
 * PNG 太大就退成 JPEG，产出稳定在几十 KB 以内。
 */
export async function shrinkImage(file: File, max = 256): Promise<string> {
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, max / Math.max(bitmap.width, bitmap.height));
    const w = Math.max(1, Math.round(bitmap.width * scale));
    const h = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("no-canvas");
    ctx.drawImage(bitmap, 0, 0, w, h);
    bitmap.close?.();
    const png = canvas.toDataURL("image/png");
    return png.length > 120 * 1024 ? canvas.toDataURL("image/jpeg", 0.86) : png;
  } catch {
    /* 老浏览器 / 特殊格式：退回原图，后端仍会拦体积 */
    return await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ""));
      reader.onerror = () => reject(new Error("read-failed"));
      reader.readAsDataURL(file);
    });
  }
}
