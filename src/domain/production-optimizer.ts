import { randomUUID } from "node:crypto";

import type {
  ProductionPlan,
  ProductionSlot,
  SceneTechnical,
  UniqueSceneCluster,
  VideoTechnicalScript,
} from "./types.js";

interface SceneRef {
  ref: string;
  videoId: string;
  sceneNumber: number;
  scene: SceneTechnical;
}

const tokenize = (text: string): Set<string> =>
  new Set(
    text
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, " ")
      .split(/\s+/)
      .filter(Boolean),
  );

const jaccardSimilarity = (a: Set<string>, b: Set<string>): number => {
  if (a.size === 0 || b.size === 0) {
    return 0;
  }

  let intersection = 0;
  for (const token of a) {
    if (b.has(token)) {
      intersection += 1;
    }
  }

  const union = new Set([...a, ...b]).size;
  return intersection / union;
};

const sceneSimilarity = (left: SceneTechnical, right: SceneTechnical): number => {
  const strictSignals = [
    left.location === right.location ? 1 : 0,
    left.shotType === right.shotType ? 1 : 0,
    left.lightingType === right.lightingType ? 1 : 0,
    left.productInvolved === right.productInvolved ? 1 : 0,
  ];

  const tokenLeft = tokenize(`${left.action} ${left.dialogue} ${left.onScreenText}`);
  const tokenRight = tokenize(`${right.action} ${right.dialogue} ${right.onScreenText}`);

  const semanticSimilarity = jaccardSimilarity(tokenLeft, tokenRight);
  const strictAverage = strictSignals.reduce((acc, value) => acc + value, 0) / strictSignals.length;

  return 0.65 * strictAverage + 0.35 * semanticSimilarity;
};

const flattenScenes = (scripts: VideoTechnicalScript[]): SceneRef[] => {
  const scenes: SceneRef[] = [];

  for (const script of scripts) {
    for (const scene of script.scenes) {
      scenes.push({
        ref: `${script.videoId}#scene-${scene.number}`,
        videoId: script.videoId,
        sceneNumber: scene.number,
        scene,
      });
    }
  }

  return scenes;
};

const buildSceneClusters = (scenes: SceneRef[]): UniqueSceneCluster[] => {
  const clusters: UniqueSceneCluster[] = [];

  for (const sceneRef of scenes) {
    let assigned = false;

    for (const cluster of clusters) {
      const similarity = sceneSimilarity(sceneRef.scene, cluster.representative);
      if (similarity >= 0.85) {
        cluster.sceneRefs.push(sceneRef.ref);
        assigned = true;
        break;
      }
    }

    if (!assigned) {
      clusters.push({
        clusterId: randomUUID(),
        masterSceneId: sceneRef.ref,
        sceneRefs: [sceneRef.ref],
        representative: sceneRef.scene,
      });
    }
  }

  return clusters;
};

const transitionCost = (from: SceneTechnical | null, to: SceneTechnical): number => {
  if (!from) {
    return 0;
  }

  let cost = 0;
  if (from.location !== to.location) {
    cost += 40;
  }
  if (from.lightingType !== to.lightingType) {
    cost += 15;
  }
  if (from.shotType !== to.shotType) {
    cost += 8;
  }

  const actorOverlap = from.actors.filter((actor) => to.actors.includes(actor)).length;
  if (actorOverlap === 0) {
    cost += 10;
  }

  return cost;
};

const optimizeRecordingOrder = (scenes: SceneRef[]): SceneRef[] => {
  if (scenes.length <= 1) {
    return scenes;
  }

  const remaining = [...scenes];

  const locationFrequency = new Map<string, number>();
  for (const scene of scenes) {
    locationFrequency.set(scene.scene.location, (locationFrequency.get(scene.scene.location) ?? 0) + 1);
  }

  remaining.sort(
    (a, b) => (locationFrequency.get(b.scene.location) ?? 0) - (locationFrequency.get(a.scene.location) ?? 0),
  );

  const ordered: SceneRef[] = [remaining.shift()!];

  while (remaining.length > 0) {
    const current = ordered[ordered.length - 1];
    if (!current) {
      break;
    }

    let bestIndex = 0;
    let bestCost = Number.POSITIVE_INFINITY;

    for (let index = 0; index < remaining.length; index += 1) {
      const candidate = remaining[index];
      if (!candidate) {
        continue;
      }

      const cost = transitionCost(current.scene, candidate.scene);
      if (cost < bestCost) {
        bestCost = cost;
        bestIndex = index;
      }
    }

    const [next] = remaining.splice(bestIndex, 1);
    if (!next) {
      break;
    }
    ordered.push(next);
  }

  return ordered;
};

const buildSchedule = (orderedScenes: SceneRef[]): ProductionSlot[] => {
  const slots: ProductionSlot[] = [];

  const workdayMinutes = 8 * 60;
  const setupBaseMinutes = 12;

  let day = 1;
  let consumedMinutes = 0;
  let cursorHour = 9;
  let cursorMinute = 0;
  let previousScene: SceneTechnical | null = null;

  for (const sceneRef of orderedScenes) {
    const extraTransition = transitionCost(previousScene, sceneRef.scene);
    const sceneMinutes = Math.ceil(sceneRef.scene.durationSec / 60) + setupBaseMinutes + extraTransition;

    if (consumedMinutes + sceneMinutes > workdayMinutes) {
      day += 1;
      consumedMinutes = 0;
      cursorHour = 9;
      cursorMinute = 0;
      previousScene = null;
    }

    const start = `${String(cursorHour).padStart(2, "0")}:${String(cursorMinute).padStart(2, "0")}`;

    consumedMinutes += sceneMinutes;
    const totalMinutesFromStart = (cursorHour - 9) * 60 + cursorMinute + sceneMinutes;
    cursorHour = 9 + Math.floor(totalMinutesFromStart / 60);
    cursorMinute = totalMinutesFromStart % 60;

    const end = `${String(cursorHour).padStart(2, "0")}:${String(cursorMinute).padStart(2, "0")}`;

    slots.push({
      day,
      location: sceneRef.scene.location,
      start,
      end,
      sceneRefs: [sceneRef.ref],
    });

    previousScene = sceneRef.scene;
  }

  return slots;
};

export const optimizeProduction = (scripts: VideoTechnicalScript[]): ProductionPlan => {
  const sceneRefs = flattenScenes(scripts);
  const clusters = buildSceneClusters(sceneRefs);
  const ordered = optimizeRecordingOrder(sceneRefs);
  const schedule = buildSchedule(ordered);

  const locations = new Set<string>();
  const actors = new Set<string>();
  const products = new Set<string>();
  const props = new Set<string>();
  const technicalResources = new Set<string>();

  for (const sceneRef of sceneRefs) {
    locations.add(sceneRef.scene.location);
    products.add(sceneRef.scene.productInvolved);

    for (const actor of sceneRef.scene.actors) {
      actors.add(actor);
    }

    for (const prop of sceneRef.scene.props) {
      props.add(prop);
    }

    for (const resource of sceneRef.scene.technicalResources) {
      technicalResources.add(resource);
    }
  }

  return {
    generatedAt: new Date().toISOString(),
    totalUniqueScenes: clusters.length,
    totalLocations: locations.size,
    totalActorsNeeded: actors.size,
    totalProducts: products.size,
    totalProps: props.size,
    totalTechnicalResources: technicalResources.size,
    optimalRecordingOrder: ordered.map((sceneRef, index) => ({
      sceneRef: sceneRef.ref,
      videoId: sceneRef.videoId,
      sceneNumber: sceneRef.sceneNumber,
      location: sceneRef.scene.location,
      reason:
        index === 0
          ? "Inicio por locación con mayor densidad de escenas"
          : "Minimiza cambios de locación/iluminación y continuidad operativa",
    })),
    suggestedSchedule: schedule,
    sceneClusters: clusters,
  };
};
