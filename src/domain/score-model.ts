import type {
  ContextContract,
  Recipe,
  ScoreBreakdown,
  ScoreVariables,
  ScoreWeights,
} from "./types.js";
import { clamp, cosineLikeKeywordSimilarity, normalizeWeights, round } from "../lib/math.js";

export const DEFAULT_SCORE_WEIGHTS: ScoreWeights = normalizeWeights({
  relevance: 0.23,
  promoIntensity: 0.12,
  platformAffinity: 0.15,
  funnelAffinity: 0.16,
  temporality: 0.1,
  engagementPotential: 0.16,
  differentiation: 0.08,
});

const weightedSum = (weights: ScoreWeights, variables: ScoreVariables): number => {
  return (
    weights.relevance * variables.relevance +
    weights.promoIntensity * variables.promoIntensity +
    weights.platformAffinity * variables.platformAffinity +
    weights.funnelAffinity * variables.funnelAffinity +
    weights.temporality * variables.temporality +
    weights.engagementPotential * variables.engagementPotential +
    weights.differentiation * variables.differentiation
  );
};

const computeRelevance = (context: ContextContract, recipe: Recipe): number => {
  const objectiveSimilarity = cosineLikeKeywordSimilarity(context.normalizedObjective, recipe.objective);
  const tagSimilarity = recipe.objectiveTags.some((tag) => context.normalizedObjective.toLowerCase().includes(tag))
    ? 0.8
    : 0.4;

  return clamp(0.6 * objectiveSimilarity + 0.4 * tagSimilarity);
};

const computePromoIntensity = (context: ContextContract, recipe: Recipe): number => {
  return clamp(1 - Math.abs(recipe.basePromotionIntensity - context.targetPromotionIntensity));
};

const computePlatformAffinity = (context: ContextContract, recipe: Recipe): number => {
  const scores = context.platformProfile.platforms.map((platform) => recipe.platformAffinity[platform]);
  const sum = scores.reduce((acc, value) => acc + value, 0);
  return clamp(sum / Math.max(scores.length, 1));
};

const computeFunnelAffinity = (context: ContextContract, recipe: Recipe): number => {
  const weighted =
    context.funnelProbabilities.TOFU * recipe.funnelAffinity.TOFU +
    context.funnelProbabilities.MOFU * recipe.funnelAffinity.MOFU +
    context.funnelProbabilities.BOFU * recipe.funnelAffinity.BOFU;

  return clamp(weighted);
};

const computeTemporality = (context: ContextContract): number => {
  const { seasonFit, trendMomentum, eventUrgency } = context.temporalSignal;
  return clamp(0.45 * seasonFit + 0.45 * trendMomentum + 0.1 * eventUrgency);
};

const computeEngagementPotential = (context: ContextContract, recipe: Recipe): number => {
  const platformEnergy = context.platformProfile.strictVertical ? 0.08 : 0;
  return clamp(recipe.engagementPrior + platformEnergy);
};

const computeDifferentiation = (recipe: Recipe): number => {
  return clamp(recipe.differentiationPrior);
};

export const calculateScoreBreakdown = (
  context: ContextContract,
  recipe: Recipe,
  weights: ScoreWeights = DEFAULT_SCORE_WEIGHTS,
): ScoreBreakdown => {
  const normalizedWeights = normalizeWeights(weights);

  const variables: ScoreVariables = {
    relevance: computeRelevance(context, recipe),
    promoIntensity: computePromoIntensity(context, recipe),
    platformAffinity: computePlatformAffinity(context, recipe),
    funnelAffinity: computeFunnelAffinity(context, recipe),
    temporality: computeTemporality(context),
    engagementPotential: computeEngagementPotential(context, recipe),
    differentiation: computeDifferentiation(recipe),
  };

  const weightedScore = clamp(weightedSum(normalizedWeights, variables));

  return {
    recipeId: recipe.id,
    variables,
    weightedScore: round(weightedScore, 4),
    score: round(weightedScore * 100),
  };
};

export const updateScoreWeights = (
  current: ScoreWeights,
  learnedCandidate: ScoreWeights,
  learningRate = 0.1,
  maxDeltaPerWeight = 0.08,
): ScoreWeights => {
  const nextRaw = { ...current };

  for (const key of Object.keys(current) as Array<keyof ScoreWeights>) {
    const delta = learnedCandidate[key] - current[key];
    const boundedDelta = clamp(delta, -maxDeltaPerWeight, maxDeltaPerWeight);
    nextRaw[key] = current[key] + learningRate * boundedDelta;
  }

  return normalizeWeights(nextRaw);
};
