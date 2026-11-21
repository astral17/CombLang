export const prototypeSchemaVersion = 1 as const;

export type ItemPrototypeKey = `item:${string}`;
export type FluidPrototypeKey = `fluid:${string}`;
export type RecipePrototypeKey = `recipe:${string}`;
export type EntityPrototypeKey = `entity:${string}`;
export type QualityPrototypeKey = `quality:${string}`;
export type RecipeCategoryPrototypeKey = `recipe-category:${string}`;
export type VirtualSignalPrototypeKey = `virtual:${string}`;
export type SpaceLocationPrototypeKey = `space-location:${string}`;
export type AsteroidChunkPrototypeKey = `asteroid-chunk:${string}`;
export type ProductPrototypeKey = ItemPrototypeKey | FluidPrototypeKey;
export type PrototypeKey =
  | ProductPrototypeKey
  | RecipePrototypeKey
  | EntityPrototypeKey
  | QualityPrototypeKey
  | RecipeCategoryPrototypeKey
  | VirtualSignalPrototypeKey
  | SpaceLocationPrototypeKey
  | AsteroidChunkPrototypeKey;

export interface PrototypeMod {
  readonly name: string;
  readonly version: string;
}

export interface PrototypeEnvironment {
  readonly factorioVersion: string;
  readonly expansions: readonly string[];
  readonly mods: readonly PrototypeMod[];
  readonly startupSettingsIdentity?: string;
  /** Explicit captured values; omission means unknown, [] means no startup settings. */
  readonly startupSettings?: readonly PrototypeStartupSetting[];
  readonly generatorVersion: string;
  /** Informational provenance only; excluded from deterministic content identity. */
  readonly generatedAt?: string;
}

export interface PrototypeStartupSetting {
  readonly name: string;
  readonly value:
    | boolean
    | number
    | string
    | Readonly<{ r?: number; g?: number; b?: number; a?: number }>
    | readonly number[];
}

export interface PrototypeDatabaseCapabilities {
  readonly itemStackSizes: boolean;
  readonly fluids: boolean;
  readonly recipes: boolean;
  readonly entities: boolean;
  /** Complete circuit coverage; false still permits explicit per-entity facts. */
  readonly entityCircuitCapabilities: boolean;
  readonly qualities: boolean;
  readonly recipeCategories: boolean;
  readonly virtualSignals: boolean;
  readonly spaceLocations: boolean;
  readonly asteroidChunks: boolean;
}

export interface ItemPrototype {
  readonly key: ItemPrototypeKey;
  readonly name: string;
  readonly stackSize?: number;
}

export interface FluidPrototype {
  readonly key: FluidPrototypeKey;
  readonly name: string;
}

interface RecipeComponentFieldShape {
  readonly amount?: number;
  readonly amountMin?: number;
  readonly amountMax?: number;
  readonly extraCountFraction?: number;
  readonly probability?: number;
  /** Independent product roll; distinct from the shared roll interval. */
  readonly independentProbability?: number;
  readonly sharedProbability?: { readonly min: number; readonly max: number };
  readonly ignoredByStats?: number;
  readonly ignoredByProductivity?: number;
  readonly affectedByQuality?: boolean;
  readonly qualityChange?: number;
  readonly qualityMin?: QualityPrototypeKey;
  readonly qualityMax?: QualityPrototypeKey;
  /** Item product spoil fraction, in [0, 1). */
  readonly percentSpoiled?: number;
  readonly alwaysFresh?: boolean;
  readonly resetFreshnessOnCraft?: boolean;
  /** Item ingredient influence on product spoilage, in [0, 1]. */
  readonly spoilWeight?: number;
  /** Fluid ingredient/product routing; zero is the native default sentinel. */
  readonly fluidboxIndex?: number;
  readonly fluidboxMultiplier?: number;
  /** Only effective when fluidboxIndex is explicitly defined. */
  readonly optionalFluidboxIndexes?: readonly number[];
  readonly temperature?: number;
  readonly temperatureMin?: number;
  readonly temperatureMax?: number;
}

export type ItemRecipeIngredient = RecipeComponentFieldShape & {
  readonly prototype: ItemPrototypeKey;
  readonly amount: number;
  readonly amountMin?: never;
  readonly amountMax?: never;
  readonly extraCountFraction?: never;
  readonly probability?: never;
  readonly independentProbability?: never;
  readonly sharedProbability?: never;
  readonly ignoredByProductivity?: never;
  readonly affectedByQuality?: never;
  readonly percentSpoiled?: never;
  readonly alwaysFresh?: never;
  readonly resetFreshnessOnCraft?: never;
  readonly fluidboxIndex?: never;
  readonly fluidboxMultiplier?: never;
  readonly optionalFluidboxIndexes?: never;
  readonly temperature?: never;
  readonly temperatureMin?: never;
  readonly temperatureMax?: never;
};

export type FluidRecipeIngredient = RecipeComponentFieldShape & {
  readonly prototype: FluidPrototypeKey;
  readonly amount: number;
  readonly amountMin?: never;
  readonly amountMax?: never;
  readonly extraCountFraction?: never;
  readonly probability?: never;
  readonly independentProbability?: never;
  readonly sharedProbability?: never;
  readonly ignoredByProductivity?: never;
  readonly affectedByQuality?: never;
  readonly qualityChange?: never;
  readonly qualityMin?: never;
  readonly qualityMax?: never;
  readonly percentSpoiled?: never;
  readonly alwaysFresh?: never;
  readonly resetFreshnessOnCraft?: never;
  readonly spoilWeight?: never;
};

export type ItemRecipeProduct = RecipeComponentFieldShape & {
  readonly prototype: ItemPrototypeKey;
  readonly spoilWeight?: never;
  readonly fluidboxIndex?: never;
  readonly fluidboxMultiplier?: never;
  readonly optionalFluidboxIndexes?: never;
  readonly temperature?: never;
  readonly temperatureMin?: never;
  readonly temperatureMax?: never;
};

export type FluidRecipeProduct = RecipeComponentFieldShape & {
  readonly prototype: FluidPrototypeKey;
  readonly extraCountFraction?: never;
  readonly affectedByQuality?: never;
  readonly qualityChange?: never;
  readonly qualityMin?: never;
  readonly qualityMax?: never;
  readonly percentSpoiled?: never;
  readonly alwaysFresh?: never;
  readonly resetFreshnessOnCraft?: never;
  readonly spoilWeight?: never;
  readonly temperatureMin?: never;
  readonly temperatureMax?: never;
};

export type RecipeIngredient = ItemRecipeIngredient | FluidRecipeIngredient;
export type RecipeProduct = ItemRecipeProduct | FluidRecipeProduct;
export type RecipeComponent = RecipeIngredient | RecipeProduct;

export interface RecipePrototype {
  readonly key: RecipePrototypeKey;
  readonly name: string;
  readonly categories: readonly string[];
  readonly energy: number;
  readonly ingredients: readonly RecipeIngredient[];
  readonly products: readonly RecipeProduct[];
  readonly mainProduct?: ProductPrototypeKey;
  readonly enabledByDefault?: boolean;
  readonly allowProductivity?: boolean;
  readonly hidden?: boolean;
}

export interface EntityCircuitCapabilities {
  readonly read: boolean;
  readonly enableDisable: boolean;
  readonly readContents: boolean;
  readonly setFilters: boolean;
  readonly setRequests: boolean;
  readonly setRecipe: boolean;
  readonly readRecipe: boolean;
  readonly readFinishedCraft: boolean;
  readonly outputSignals: boolean;
}

export interface EntityCraftingCapabilities {
  readonly categories: readonly string[];
  readonly supportsFluids: boolean;
}

export interface EntityPrototype {
  readonly key: EntityPrototypeKey;
  readonly name: string;
  readonly type: string;
  /** True only when raw flags prove player blueprint creation is allowed; omission is unknown. */
  readonly blueprintEligible?: boolean;
  /** One physical circuit connector has shared red/green lanes; omission is unknown. */
  readonly circuitConnectorTopology?: 'single-shared';
  /** Concrete copper endpoints proven by direct raw wire geometry; omission is unknown. */
  readonly copperWireConnectorIds?: readonly (5 | 6)[];
  /** Omission means the raw source did not provide an ordinary placement footprint. */
  readonly tileWidth?: number;
  readonly tileHeight?: number;
  /** Maximum circuit wire reach from the raw prototype; omission means unknown. */
  readonly circuitWireMaxDistance?: number;
  /** Omission means unknown, never an implicit all-false capability record. */
  readonly circuit?: EntityCircuitCapabilities;
  readonly crafting?: EntityCraftingCapabilities;
}

export interface QualityPrototype {
  readonly key: QualityPrototypeKey;
  readonly name: string;
  readonly level: number;
  /** Missing means unknown in older datasets; null explicitly terminates the chain. */
  readonly next?: QualityPrototypeKey | null;
}

export interface RecipeCategoryPrototype {
  readonly key: RecipeCategoryPrototypeKey;
  readonly name: string;
}

export interface VirtualSignalPrototype {
  readonly key: VirtualSignalPrototypeKey;
  readonly name: string;
}

/** Names captured from the raw `planet` and `space-location` categories. */
export interface SpaceLocationPrototype {
  readonly key: SpaceLocationPrototypeKey;
  readonly name: string;
}

/** Names captured from the raw `asteroid-chunk` category. */
export interface AsteroidChunkPrototype {
  readonly key: AsteroidChunkPrototypeKey;
  readonly name: string;
}

export interface PrototypeIndexes {
  readonly recipesByProduct: Readonly<Record<ProductPrototypeKey, readonly RecipePrototypeKey[]>>;
}

export interface PrototypeDatabaseV1 {
  readonly schemaVersion: typeof prototypeSchemaVersion;
  readonly environment: PrototypeEnvironment;
  readonly capabilities: PrototypeDatabaseCapabilities;
  readonly items: readonly ItemPrototype[];
  readonly fluids: readonly FluidPrototype[];
  readonly recipes: readonly RecipePrototype[];
  readonly entities: readonly EntityPrototype[];
  readonly qualities: readonly QualityPrototype[];
  readonly recipeCategories: readonly RecipeCategoryPrototype[];
  readonly virtualSignals: readonly VirtualSignalPrototype[];
  readonly spaceLocations: readonly SpaceLocationPrototype[];
  readonly asteroidChunks: readonly AsteroidChunkPrototype[];
  readonly indexes: PrototypeIndexes;
}
