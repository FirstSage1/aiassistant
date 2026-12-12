import fs from "node:fs";
import path from "node:path";

/**
 * Атомарная запись JSON. На Windows rename поверх существующего файла иногда
 * падает с EPERM/EBUSY (антивирус или индексатор держат файл) — повторяем
 * несколько раз, а в крайнем случае пишем напрямую.
 */
export function writeFileAtomic(file: string, data: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, data, "utf8");
  for (let attempt = 1; attempt <= 5; attempt += 1) {
    try {
      fs.renameSync(tmp, file);
      return;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== "EPERM" && code !== "EBUSY" && code !== "EACCES") throw error;
      if (attempt === 5) {
        fs.writeFileSync(file, data, "utf8");
        try {
          fs.unlinkSync(tmp);
        } catch {
          // временный файл мог остаться — не критично
        }
        return;
      }
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20 * attempt);
    }
  }
}
