export type Platform = "instagram" | "tiktok" | "shorts";

export type FunnelStage = "TOFU" | "MOFU" | "BOFU";

export type FunnelType = FunnelStage | "HYBRID";

export type NarrativeType =
  | "PAS"
  | "AIDA"
  | "Story"
  | "Problem-Solution"
  | "BAB"
  | "Framework"
  | "Myth-Busting"
  | "Trend-Hijack";

export type PhaseStatus = "pending" | "completed" | "stale";

export interface StrategicInput {
  businessType: string;
  objective: string;
  promotion?: string;
  platforms: Platform[];
  audience: string;
  constraints?: string[];
  tone?: string;
  seasonality?: string;
  trendSignal?: number;
  businessTwist?: string;
  funnelHint?: FunnelType;
}

export interface HardRuleViolation {
  ruleId: string;
  message: string;
  severity: "error" | "warning";
}

export interface FunnelProbabilities {
  TOFU: number;
  MOFU: number;
  BOFU: number;
}

export interface ContextContract {
  snapshotId: string;
  normalizedObjective: string;
  normalizedPromotion?: string;
  normalizedAudience: string;
  businessType: string;
  businessTwist?: string;
  platformProfile: {
    platforms: Platform[];
    strictVertical: boolean;
    maxDurationSec: number;
  };
  hardRules: string[];
  violations: HardRuleViolation[];
  valid: boolean;
  funnelHint?: FunnelType;
  funnelProbabilities: FunnelProbabilities;
  targetPromotionIntensity: number;
  temporalSignal: {
    seasonFit: number;
    trendMomentum: number;
    eventUrgency: number;
  };
}

export interface Recipe {
  id: string;
  name: string;
  objective: string;
  structureType: NarrativeType;
  idealScenario: string;
  dynamicVariables: string[];
  funnelType: FunnelType;
  platformTypes: Platform[];
  narrativeType: NarrativeType;
  basePromotionIntensity: number;
  objectiveTags: string[];
  funnelAffinity: FunnelProbabilities;
  platformAffinity: Record<Platform, number>;
  engagementPrior: number;
  differentiationPrior: number;
  sceneTemplate: SceneTemplate;
}

export interface SceneTemplate {
  acts: Array<"Hook" | "Contexto" | "Desarrollo" | "Giro" | "Oferta" | "CTA">;
  baseSceneCount: number;
}

export interface ScoreWeights {
  relevance: number;
  promoIntensity: number;
  platformAffinity: number;
  funnelAffinity: number;
  temporality: number;
  engagementPotential: number;
  differentiation: number;
}

export interface ScoreVariables {
  relevance: number;
  promoIntensity: number;
  platformAffinity: number;
  funnelAffinity: number;
  temporality: number;
  engagementPotential: number;
  differentiation: number;
}

export interface ScoreBreakdown {
  recipeId: string;
  variables: ScoreVariables;
  weightedScore: number;
  score: number;
}

export interface IdeaVariation {
  variationId: string;
  recipeId: string;
  title: string;
  objective: string;
  platform: Platform;
  funnel: FunnelType;
  structureType: NarrativeType;
  dynamicValues: Record<string, string>;
  score: number;
  scoreBreakdown: ScoreBreakdown;
}

export interface IdeaBatch {
  batchId: string;
  snapshotId: string;
  createdAt: string;
  variations: IdeaVariation[];
}

export interface FavoriteSelection {
  selectedVariationIds: string[];
  selectedAt: string;
}

export interface SceneTechnical {
  number: number;
  durationSec: number;
  shotType: string;
  action: string;
  dialogue: string;
  onScreenText: string;
  requiredResource: string;
  productInvolved: string;
  lightingType: string;
  audio: string;
  transition: string;
  location: string;
  actors: string[];
  props: string[];
  technicalResources: string[];
}

export interface VideoTechnicalScript {
  videoId: string;
  variationId: string;
  videoName: string;
  objective: string;
  platform: Platform;
  funnel: FunnelType;
  estimatedDurationSec: number;
  totalScenes: number;
  scenes: SceneTechnical[];
}

export interface RiderMaster {
  masterId: string;
  projectId: string;
  version: number;
  generatedAt: string;
  business: string;
  globalObjective: string;
  videos: VideoTechnicalScript[];
  consolidatedIndexes: {
    resources: Record<string, string[]>;
    products: Record<string, string[]>;
    audio: Record<string, string[]>;
    lighting: Record<string, string[]>;
    transitions: Record<string, string[]>;
    summary: {
      totalVideos: number;
      totalScenes: number;
      totalEstimatedDurationSec: number;
    };
  };
}

export interface UniqueSceneCluster {
  clusterId: string;
  masterSceneId: string;
  sceneRefs: string[];
  representative: SceneTechnical;
}

export interface ProductionSlot {
  day: number;
  location: string;
  start: string;
  end: string;
  sceneRefs: string[];
}

export interface ProductionPlan {
  generatedAt: string;
  totalUniqueScenes: number;
  totalLocations: number;
  totalActorsNeeded: number;
  totalProducts: number;
  totalProps: number;
  totalTechnicalResources: number;
  optimalRecordingOrder: Array<{
    sceneRef: string;
    videoId: string;
    sceneNumber: number;
    location: string;
    reason: string;
  }>;
  suggestedSchedule: ProductionSlot[];
  sceneClusters: UniqueSceneCluster[];
}

export interface Project {
  id: string;
  createdAt: string;
  updatedAt: string;
  phaseStatus: {
    phase0: PhaseStatus;
    phase1: PhaseStatus;
    phase2: PhaseStatus;
    phase3: PhaseStatus;
    phase4: PhaseStatus;
  };
  phase0?: {
    input: StrategicInput;
    contract: ContextContract;
  };
  phase1?: IdeaBatch;
  phase2?: FavoriteSelection;
  phase3?: {
    generatedAt: string;
    scripts: VideoTechnicalScript[];
  };
  phase4?: RiderMaster;
  productionPlan?: ProductionPlan;
}
