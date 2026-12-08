import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { seedData, type StoreData } from "./seed.ts";

const clone = <T>(value: T): T => structuredClone(value);

export class JsonStore {
  private data: StoreData = clone(seedData);
  readonly filePath: string;
  private writeQueue: Promise<void> = Promise.resolve();

  constructor(filePath = process.env.DATA_FILE ?? "./data/vision-ai.json") {
    this.filePath = resolve(filePath);
  }

  async init() {
    try {
      const stored = JSON.parse(await readFile(this.filePath, "utf8")) as Partial<StoreData>;
      this.data = {
        organizations: stored.organizations ?? clone(seedData.organizations),
        members: stored.members ?? clone(seedData.members),
        invites: stored.invites ?? clone(seedData.invites),
        contentRequests: stored.contentRequests ?? clone(seedData.contentRequests),
        mediaProjects: stored.mediaProjects ?? clone(seedData.mediaProjects),
        notifications: stored.notifications ?? clone(seedData.notifications),
        pipelineRuns: stored.pipelineRuns ?? clone(seedData.pipelineRuns),
        gpuQueue: stored.gpuQueue ?? clone(seedData.gpuQueue),
        devDriveFolders: stored.devDriveFolders ?? clone(seedData.devDriveFolders),
        devDriveFiles: stored.devDriveFiles ?? clone(seedData.devDriveFiles)
      };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      await this.persist();
    }
  }

  snapshot() {
    return clone(this.data);
  }

  async update(mutator: (draft: StoreData) => void) {
    const next = clone(this.data);
    mutator(next);
    this.data = next;
    await this.persist();
    return this.snapshot();
  }

  private async persist() {
    const payload = JSON.stringify(this.data, null, 2);
    this.writeQueue = this.writeQueue.then(async () => {
      await mkdir(dirname(this.filePath), { recursive: true });
      const tempPath = `${this.filePath}.tmp`;
      await writeFile(tempPath, payload, "utf8");
      await rename(tempPath, this.filePath);
    });
    await this.writeQueue;
  }
}
