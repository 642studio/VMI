import { randomUUID } from "node:crypto";

import type {
  ContextContract,
  FunnelProbabilities,
  FunnelType,
  HardRuleViolation,
  Platform,
  StrategicInput,
} from "./types.js";
import { clamp } from "../lib/math.js";

const MAX_PLATFORM_COUNT = 3;

const normalizeText = (value: string): string => value.trim().replace(/\s+/g, " ");

const deriveFunnelProbabilities = (input: StrategicInput): FunnelProbabilities => {
  if (input.funnelHint === "TOFU") {
    return { TOFU: 0.8, MOFU: 0.15, BOFU: 0.05 };
  }

  if (input.funnelHint === "MOFU") {
    return { TOFU: 0.15, MOFU: 0.7, BOFU: 0.15 };
  }

  if (input.funnelHint === "BOFU") {
    return { TOFU: 0.05, MOFU: 0.2, BOFU: 0.75 };
  }

  const text = `${input.objective} ${input.promotion ?? ""}`.toLowerCase();

  let tofu = 0.25;
  let mofu = 0.5;
  let bofu = 0.25;

  if (/awareness|alcance|recordaci|visibilidad|branding/.test(text)) {
    tofu += 0.2;
    mofu -= 0.1;
    bofu -= 0.1;
  }

  if (/consideraci|educa|compar|autoridad|demostrar/.test(text)) {
    mofu += 0.15;
    tofu -= 0.05;
    bofu -= 0.1;
  }

  if (/venta|reserv|compra|conversi|cerrar|oferta|promo|cup|descuento/.test(text)) {
    bofu += 0.2;
    mofu -= 0.05;
    tofu -= 0.15;
  }

  const sum = tofu + mofu + bofu;
  return {
    TOFU: clamp(tofu / sum),
    MOFU: clamp(mofu / sum),
    BOFU: clamp(bofu / sum),
  };
};

const estimateTargetPromotionIntensity = (
  funnelProbabilities: FunnelProbabilities,
  promotion?: string,
): number => {
  let base =
    0.35 * funnelProbabilities.TOFU +
    0.6 * funnelProbabilities.MOFU +
    0.85 * funnelProbabilities.BOFU;

  if (!promotion) {
    return clamp(base);
  }

  const text = promotion.toLowerCase();

  if (/2x1|descuento|urgente|stock|limitado|hoy|solo/.test(text)) {
    base += 0.12;
  }

  if (/combo|beneficio|bono|regalo/.test(text)) {
    base += 0.06;
  }

  return clamp(base);
};

const toFunnelHint = (hint?: FunnelType): FunnelType | undefined => {
  if (!hint) {
    return undefined;
  }

  return hint;
};

const buildViolations = (input: StrategicInput): HardRuleViolation[] => {
  const violations: HardRuleViolation[] = [];

  if (!input.objective.trim()) {
    violations.push({
      ruleId: "objective_required",
      message: "Objective is required.",
      severity: "error",
    });
  }

  if (!input.businessType.trim()) {
    violations.push({
      ruleId: "business_required",
      message: "Business type is required.",
      severity: "error",
    });
  }

  if (input.platforms.length === 0) {
    violations.push({
      ruleId: "platform_required",
      message: "At least one platform is required.",
      severity: "error",
    });
  }

  if (input.platforms.length > MAX_PLATFORM_COUNT) {
    violations.push({
      ruleId: "platform_limit",
      message: `A maximum of ${MAX_PLATFORM_COUNT} platforms is supported per batch.`,
      severity: "warning",
    });
  }

  if ((input.constraints ?? []).length > 12) {
    violations.push({
      ruleId: "constraints_overflow",
      message: "Too many constraints can over-constrain generation.",
      severity: "warning",
    });
  }

  return violations;
};

const derivePlatformProfile = (platforms: Platform[]) => {
  const includesShortFormOnly = platforms.every(
    (platform) => platform === "instagram" || platform === "tiktok" || platform === "shorts",
  );

  return {
    platforms,
    strictVertical: includesShortFormOnly,
    maxDurationSec: 90,
  };
};

const deriveTemporalSignal = (input: StrategicInput) => {
  const trendMomentum = clamp(input.trendSignal ?? 0.5);

  const seasonFit = input.seasonality ? 0.75 : 0.55;
  const eventUrgency = /hoy|esta semana|fin de semana|navidad|verano|black friday/i.test(
    `${input.seasonality ?? ""} ${input.promotion ?? ""}`,
  )
    ? 0.8
    : 0.45;

  return {
    seasonFit,
    trendMomentum,
    eventUrgency,
  };
};

export const deterministicFilter = (input: StrategicInput): ContextContract => {
  const violations = buildViolations(input);
  const valid = !violations.some((violation) => violation.severity === "error");

  const funnelProbabilities = deriveFunnelProbabilities(input);

  return {
    snapshotId: randomUUID(),
    normalizedObjective: normalizeText(input.objective),
    normalizedPromotion: input.promotion ? normalizeText(input.promotion) : undefined,
    normalizedAudience: normalizeText(input.audience),
    businessType: normalizeText(input.businessType),
    businessTwist: input.businessTwist ? normalizeText(input.businessTwist) : undefined,
    platformProfile: derivePlatformProfile(input.platforms),
    hardRules: [
      "Mandatory sequence: Hook -> Contexto -> Desarrollo -> Giro -> Oferta -> CTA",
      "No creative output bypasses recipe structure",
      "Platform constraints and compliance cannot be overridden",
    ],
    violations,
    valid,
    funnelHint: toFunnelHint(input.funnelHint),
    funnelProbabilities,
    targetPromotionIntensity: estimateTargetPromotionIntensity(funnelProbabilities, input.promotion),
    temporalSignal: deriveTemporalSignal(input),
  };
};
