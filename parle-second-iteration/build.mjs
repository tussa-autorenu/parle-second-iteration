import { mkdir, copyFile, rm } from "node:fs/promises";

const destination = new URL("./dist/", import.meta.url);
await rm(destination, { recursive: true, force: true });
await mkdir(destination, { recursive: true });
await copyFile(new URL("./src/server.js", import.meta.url), new URL("./server.js", destination));
