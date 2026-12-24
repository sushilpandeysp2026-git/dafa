import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
// @ts-ignore pdfjs-dist legacy worker .mjs has no companion .d.ts
import * as pdfjsWorker from 'pdfjs-dist/legacy/build/pdf.worker.mjs';

if (typeof globalThis !== 'undefined' && !(globalThis as any).pdfjsWorker) {
  (globalThis as any).pdfjsWorker = pdfjsWorker;
}

export * from 'pdfjs-dist/legacy/build/pdf.mjs';
export default pdfjsLib;
