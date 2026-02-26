import { randomUUID } from "node:crypto";

import { RECIPE_LIBRARY } from "./recipe-library.js";
import { calculateScoreBreakdown, DEFAULT_SCORE_WEIGHTS } from "./score-model.js";
import type {
  ContextContract,
  IdeaBatch,
  IdeaVariation,
  Recipe,
  ScoreWeights,
  StrategicInput,
} from "./types.js";

interface RecipeSelectionOptions {
  maxRecipes?: number;
  variationsPerRecipe?: number;
  weights?: ScoreWeights;
  strategicInput: StrategicInput;
}

interface RankedRecipe {
  recipe: Recipe;
  score: number;
  scoreBreakdown: ReturnType<typeof calculateScoreBreakdown>;
}

const FALLBACK_DYNAMIC_VALUE = "definir_en_edicion";

const resolveDynamicValue = (variable: string, input: StrategicInput, recipe: Recipe, variationIndex: number): string => {
  const map: Record<string, string> = {
    trigger_visual: `Momento impactante de ${input.businessType}`,
    dolor_latente: `Problema real de ${input.audience}`,
    dato_sorpresa: `Dato poco conocido sobre ${input.businessType}`,
    beneficio_macro: input.objective,
    cta_descubrimiento: "Descubre más en el perfil",
    mito_comun: `Mito común sobre ${input.businessType}`,
    realidad_clave: "Realidad demostrable en escena",
    prueba_rapida: "Prueba visual corta",
    cta_guardar: "Guárdalo para usarlo después",
    escena_cotidiana: `Escena cotidiana de ${input.audience}`,
    friccion: "Fricción principal del día a día",
    consecuencia: "Resultado de no resolverlo",
    promesa_general: input.objective,
    cta_comentar: "Comenta tu caso",
    estado_inicial: "Antes de aplicar la solución",
    estado_final: "Resultado visible",
    mecanismo: "Cómo funciona en la práctica",
    prueba: "Evidencia en cámara",
    oferta_puente: input.promotion ?? "Beneficio complementario",
    cta_info: "Solicita más detalles",
    opcion_a: "Alternativa tradicional",
    opcion_b: "Alternativa propuesta",
    criterios: "Costo, resultado y tiempo",
    resultado: "Conclusión comparativa",
    promo_suave: input.promotion ?? "Promoción contextual",
    cta_dm: "Envíanos DM",
    paso1: "Paso 1 práctico",
    paso2: "Paso 2 práctico",
    paso3: "Paso 3 práctico",
    error_comun: "Error que se debe evitar",
    oferta_relacionada: input.promotion ?? "Oferta complementaria",
    cta_visita: "Visita el perfil",
    precio_ancla: "Precio regular",
    precio_actual: "Precio promocional",
    bono: "Bono adicional",
    ventana_tiempo: "Vigente por tiempo limitado",
    stock: "Cupos limitados",
    cta_compra_reserva: "Reserva ahora",
    objecion_top1: "Objeción más frecuente",
    respuesta_prueba: "Respuesta con prueba",
    garantia: "Garantía clara",
    oferta_final: input.promotion ?? "Oferta de cierre",
    cta_transaccional: "Compra/Reserva ahora",
    tipo_testimonio: "Testimonio real",
    resultado_numerico: "Resultado cuantificable",
    perfil_cliente: `Cliente tipo: ${input.audience}`,
    promo: input.promotion ?? "Oferta principal",
    cta_directo: "Acción directa inmediata",
    tip_experto: `Tip experto para ${input.businessType}`,
    pasos: "Secuencia corta aplicable hoy",
    beneficio_inmediato: "Resultado rápido",
    oferta_contextual: input.promotion ?? "Oferta contextual",
    cta_mixto: "Aprende más y agenda",
    personaje: "Cliente representativo",
    conflicto: "Problema inicial",
    punto_inflexion: "Momento de cambio",
    adaptacion_marca: `Adaptado a ${input.businessType}`,
    mensaje_core: input.objective,
    giro_emocional: "Cambio emocional clave",
    oferta_variable: input.promotion ?? "Oferta adaptable",
    cta_segun_etapa: "CTA según madurez",
    trend_id: `trend_${variationIndex + 1}`,
  };

  return map[variable] ?? `${FALLBACK_DYNAMIC_VALUE}_${recipe.id}_${variable}_${variationIndex + 1}`;
};

const isRecipeEligible = (recipe: Recipe, context: ContextContract): boolean => {
  const platformEligible = context.platformProfile.platforms.some((platform) => recipe.platformTypes.includes(platform));

  if (!platformEligible) {
    return false;
  }

  if (!context.funnelHint || context.funnelHint === "HYBRID") {
    return true;
  }

  return recipe.funnelType === context.funnelHint || recipe.funnelType === "HYBRID";
};

const selectRankedRecipes = (
  context: ContextContract,
  options: RecipeSelectionOptions,
): RankedRecipe[] => {
  const weights = options.weights ?? DEFAULT_SCORE_WEIGHTS;

  return RECIPE_LIBRARY.filter((recipe) => isRecipeEligible(recipe, context))
    .map((recipe) => {
      const scoreBreakdown = calculateScoreBreakdown(context, recipe, weights);
      return {
        recipe,
        score: scoreBreakdown.score,
        scoreBreakdown,
      };
    })
    .sort((a, b) => b.score - a.score);
};

const resolveFunnel = (recipe: Recipe, context: ContextContract): IdeaVariation["funnel"] => {
  if (recipe.funnelType !== "HYBRID") {
    return recipe.funnelType;
  }

  const probabilities = context.funnelProbabilities;

  if (probabilities.BOFU > probabilities.MOFU && probabilities.BOFU > probabilities.TOFU) {
    return "BOFU";
  }

  if (probabilities.TOFU > probabilities.MOFU && probabilities.TOFU > probabilities.BOFU) {
    return "TOFU";
  }

  return "MOFU";
};

export const buildIdeaBatch = (context: ContextContract, options: RecipeSelectionOptions): IdeaBatch => {
  const ranked = selectRankedRecipes(context, options);
  const maxRecipes = options.maxRecipes ?? 8;
  const variationsPerRecipe = options.variationsPerRecipe ?? 3;
  const selectedPlatform = context.platformProfile.platforms[0] ?? "instagram";

  const topRanked = ranked.slice(0, maxRecipes);

  const variations: IdeaVariation[] = [];

  for (const item of topRanked) {
    for (let variationIndex = 0; variationIndex < variationsPerRecipe; variationIndex += 1) {
      const dynamicValues: Record<string, string> = {};

      for (const variable of item.recipe.dynamicVariables) {
        dynamicValues[variable] = resolveDynamicValue(
          variable,
          options.strategicInput,
          item.recipe,
          variationIndex,
        );
      }

      variations.push({
        variationId: randomUUID(),
        recipeId: item.recipe.id,
        title: `${item.recipe.name} · Variante ${variationIndex + 1}`,
        objective: item.recipe.objective,
        platform: selectedPlatform,
        funnel: resolveFunnel(item.recipe, context),
        structureType: item.recipe.structureType,
        dynamicValues,
        score: item.score,
        scoreBreakdown: item.scoreBreakdown,
      });
    }
  }

  return {
    batchId: randomUUID(),
    snapshotId: context.snapshotId,
    createdAt: new Date().toISOString(),
    variations,
  };
};
