import { syncContent } from '../src/lib/paths.mjs';

try {
  await syncContent();
} catch (err) {
  console.error(`同步失败：${err.message}`);
  process.exitCode = 1;
}
