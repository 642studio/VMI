import { randomUUID } from "node:crypto";

import { RECIPE_LIBRARY } from "./recipe-library.js";
import type {
  ContextContract,
  IdeaVariation,
  SceneTechnical,
  VideoTechnicalScript,
} from "./types.js";

const SHOTS_BY_ACT: Record<string, string> = {
  Hook: "Primer plano",
  Contexto: "Plano medio",
  Desarrollo: "Plano detalle",
  Giro: "Plano secuencia corto",
  Oferta: "Plano producto",
  CTA: "Plano frontal",
};

const LIGHTING_BY_ACT: Record<string, string> = {
  Hook: "Contraste alto",
  Contexto: "Natural controlada",
  Desarrollo: "Key + fill",
  Giro: "Dramática suave",
  Oferta: "High-key comercial",
  CTA: "Luz frontal uniforme",
};

const AUDIO_BY_ACT: Record<string, string> = {
  Hook: "Beat corto + SFX entrada",
  Contexto: "Voz en off",
  Desarrollo: "Voz principal",
  Giro: "Acento musical",
  Oferta: "Voice-over de oferta",
  CTA: "Cierre musical + llamada a acción",
};

const TRANSITION_BY_ACT: Record<string, string> = {
  Hook: "Corte directo",
  Contexto: "Whip pan",
  Desarrollo: "Match cut",
  Giro: "Zoom cut",
  Oferta: "Corte por ritmo",
  CTA: "Fade corto",
};

const ACT_ORDER = ["Hook", "Contexto", "Desarrollo", "Giro", "Oferta", "CTA"] as const;

const toScene = (
  act: (typeof ACT_ORDER)[number],
  number: number,
  variation: IdeaVariation,
  context: ContextContract,
): SceneTechnical => {
  const primaryProduct = context.normalizedPromotion ?? context.businessType;
  const location = `${context.businessType} - set principal`;
  const firstDynamicValue = Object.values(variation.dynamicValues)[0] ?? variation.objective;

  return {
    number,
    durationSec: number === 1 ? 4 : number === ACT_ORDER.length ? 4 : 6,
    shotType: SHOTS_BY_ACT[act] ?? "Plano medio",
    action: `${act}: ejecutar bloque estructural de ${variation.title}`,
    dialogue: `${act}: mensaje orientado a ${variation.funnel}`,
    onScreenText: `${act.toUpperCase()} | ${firstDynamicValue}`,
    requiredResource: `Recurso de ${act.toLowerCase()} para ${variation.platform}`,
    productInvolved: primaryProduct,
    lightingType: LIGHTING_BY_ACT[act] ?? "Natural controlada",
    audio: AUDIO_BY_ACT[act] ?? "Voz principal",
    transition: TRANSITION_BY_ACT[act] ?? "Corte directo",
    location,
    actors: ["Talento principal"],
    props: [`Prop ${act.toLowerCase()}`],
    technicalResources: ["Cámara vertical", "Micrófono inalámbrico", "Kit de luces LED"],
  };
};

export const generateTechnicalScripts = (
  context: ContextContract,
  favorites: IdeaVariation[],
): VideoTechnicalScript[] => {
  return favorites.map((variation) => {
    const recipe = RECIPE_LIBRARY.find((item) => item.id === variation.recipeId);

    const acts = recipe?.sceneTemplate.acts ?? ACT_ORDER;

    const scenes = acts.map((act, index) =>
      toScene(act as (typeof ACT_ORDER)[number], index + 1, variation, context),
    );

    const estimatedDurationSec = scenes.reduce((acc, scene) => acc + scene.durationSec, 0);

    return {
      videoId: randomUUID(),
      variationId: variation.variationId,
      videoName: variation.title,
      objective: variation.objective,
      platform: variation.platform,
      funnel: variation.funnel,
      estimatedDurationSec,
      totalScenes: scenes.length,
      scenes,
    };
  });
};
