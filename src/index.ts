/** Sowel recipe `summer-comfort` (« Volets et Velux »). */
import { parseConfig, validateParams } from "./config.js";
import { FR, SLOTS } from "./form.js";
import { RECIPE_ID, startRunner } from "./runner.js";
import type { RecipeDefinition } from "./sowel-types.js";

export function createRecipe(): RecipeDefinition {
  return {
    id: RECIPE_ID,
    name: "Shutters and roof windows",
    description:
      "Shades each façade from the sun and the heat, airs the house every day and cools it in summer with the motorised windows",
    slots: SLOTS,
    i18n: { fr: FR },
    validate: validateParams,
    createInstance: (params, ctx) => startRunner(ctx, parseConfig(params)),
  };
}
