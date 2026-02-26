import { randomUUID } from "node:crypto";

import type { RiderMaster, VideoTechnicalScript } from "./types.js";

const pushIndex = (index: Record<string, string[]>, key: string, ref: string): void => {
  if (!index[key]) {
    index[key] = [];
  }

  if (!index[key].includes(ref)) {
    index[key].push(ref);
  }
};

export const consolidateRider = (
  projectId: string,
  business: string,
  globalObjective: string,
  scripts: VideoTechnicalScript[],
  version: number,
): RiderMaster => {
  const resources: Record<string, string[]> = {};
  const products: Record<string, string[]> = {};
  const audio: Record<string, string[]> = {};
  const lighting: Record<string, string[]> = {};
  const transitions: Record<string, string[]> = {};

  for (const video of scripts) {
    for (const scene of video.scenes) {
      const ref = `${video.videoId}#scene-${scene.number}`;
      pushIndex(resources, scene.requiredResource, ref);
      pushIndex(products, scene.productInvolved, ref);
      pushIndex(audio, scene.audio, ref);
      pushIndex(lighting, scene.lightingType, ref);
      pushIndex(transitions, scene.transition, ref);

      for (const technicalResource of scene.technicalResources) {
        pushIndex(resources, technicalResource, ref);
      }
    }
  }

  return {
    masterId: randomUUID(),
    projectId,
    version,
    generatedAt: new Date().toISOString(),
    business,
    globalObjective,
    videos: scripts,
    consolidatedIndexes: {
      resources,
      products,
      audio,
      lighting,
      transitions,
      summary: {
        totalVideos: scripts.length,
        totalScenes: scripts.reduce((acc, script) => acc + script.totalScenes, 0),
        totalEstimatedDurationSec: scripts.reduce((acc, script) => acc + script.estimatedDurationSec, 0),
      },
    },
  };
};
