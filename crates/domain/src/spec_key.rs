use serde::de::{self, Visitor};
use serde::{Deserialize, Deserializer, Serialize, Serializer};
use std::fmt;
use std::str::FromStr;

#[cfg(feature = "ts")]
use ts_rs::TS;

use crate::error::HarnessError;

/// The 9 Canonical FE & UI/UX Living Spec Keys for `cowok-design` (Story 17.3 Unified SSOT).
///
/// Rust enum variant names are preserved for backward compatibility across Layer 0–3 crates,
/// while canonical filenames converge strictly onto `.cowok-design/specs/01_PRODUCT_BRIEF.md`
/// through `09_QA_ACCEPTANCE.md` with non-destructive read-compat alias mapping for legacy
/// `01-product-overview.md` .. `09-data-and-copy.md` keys.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash)]
#[cfg_attr(feature = "ts", derive(TS))]
#[cfg_attr(
    feature = "ts",
    ts(
        export,
        export_to = "../../../packages/shared-types/src/generated/",
        type = "\"01_PRODUCT_BRIEF.md\" | \"02_BRAND_IDENTITY.md\" | \"03_UX_FLOW.md\" | \"04_DESIGN_TOKENS.md\" | \"05_SCREEN_SPECS.md\" | \"06_DATA_CONTRACT.md\" | \"07_COMPONENT_REGISTRY.md\" | \"08_INTERACTION_STATES.md\" | \"09_QA_ACCEPTANCE.md\""
    )
)]
pub enum CanonicalSpecKey {
    /// `01_PRODUCT_BRIEF.md` (legacy alias: `01-product-overview.md`)
    ProductOverview,
    /// `06_DATA_CONTRACT.md` (`FE_REQUIRED_VIEWMODEL_AND_ACTIONS_ONLY`, legacy alias: `02-database-spec.md`)
    DatabaseSpec,
    /// `03_UX_FLOW.md` (legacy alias: `03-ui-ux-spec.md`)
    UiUxSpec,
    /// `04_DESIGN_TOKENS.md` (legacy alias: `04-architecture.md`)
    Architecture,
    /// `05_SCREEN_SPECS.md` (legacy alias: `05-epics-and-stories.md`)
    EpicsAndStories,
    /// `07_COMPONENT_REGISTRY.md` (legacy alias: `06-cross-dependencies.md`)
    CrossDependencies,
    /// `08_INTERACTION_STATES.md` (legacy alias: `07-api-guidelines.md`)
    ApiGuidelines,
    /// `09_QA_ACCEPTANCE.md` (legacy alias: `08-security-tenancy.md`)
    SecurityTenancy,
    /// `02_BRAND_IDENTITY.md` (legacy alias: `09-data-and-copy.md`)
    DataAndCopy,
}

impl CanonicalSpecKey {
    pub const PRODUCT_BRIEF: Self = Self::ProductOverview;
    pub const BRAND_IDENTITY: Self = Self::DataAndCopy;
    pub const UX_FLOW: Self = Self::UiUxSpec;
    pub const DESIGN_TOKENS: Self = Self::Architecture;
    pub const SCREEN_SPECS: Self = Self::EpicsAndStories;
    pub const DATA_CONTRACT: Self = Self::DatabaseSpec;
    pub const COMPONENT_REGISTRY: Self = Self::CrossDependencies;
    pub const INTERACTION_STATES: Self = Self::ApiGuidelines;
    pub const QA_ACCEPTANCE: Self = Self::SecurityTenancy;

    /// Ordered canonical 01..09 FE & UI/UX Living Spec keys.
    pub const ALL: [CanonicalSpecKey; 9] = [
        CanonicalSpecKey::ProductOverview,   // 01_PRODUCT_BRIEF.md
        CanonicalSpecKey::DataAndCopy,       // 02_BRAND_IDENTITY.md
        CanonicalSpecKey::UiUxSpec,          // 03_UX_FLOW.md
        CanonicalSpecKey::Architecture,      // 04_DESIGN_TOKENS.md
        CanonicalSpecKey::EpicsAndStories,   // 05_SCREEN_SPECS.md
        CanonicalSpecKey::DatabaseSpec,      // 06_DATA_CONTRACT.md
        CanonicalSpecKey::CrossDependencies, // 07_COMPONENT_REGISTRY.md
        CanonicalSpecKey::ApiGuidelines,     // 08_INTERACTION_STATES.md
        CanonicalSpecKey::SecurityTenancy,   // 09_QA_ACCEPTANCE.md
    ];

    /// Canonical `.cowok-design/specs/` filename (`01_PRODUCT_BRIEF.md` .. `09_QA_ACCEPTANCE.md`).
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::ProductOverview => "01_PRODUCT_BRIEF.md",
            Self::DataAndCopy => "02_BRAND_IDENTITY.md",
            Self::UiUxSpec => "03_UX_FLOW.md",
            Self::Architecture => "04_DESIGN_TOKENS.md",
            Self::EpicsAndStories => "05_SCREEN_SPECS.md",
            Self::DatabaseSpec => "06_DATA_CONTRACT.md",
            Self::CrossDependencies => "07_COMPONENT_REGISTRY.md",
            Self::ApiGuidelines => "08_INTERACTION_STATES.md",
            Self::SecurityTenancy => "09_QA_ACCEPTANCE.md",
        }
    }

    /// Canonical hidden-spec stem stored in `V25 hidden_spec_documents` (`01_PRODUCT_BRIEF` .. `09_QA_ACCEPTANCE`).
    pub fn hidden_spec_key(&self) -> &'static str {
        match self {
            Self::ProductOverview => "01_PRODUCT_BRIEF",
            Self::DataAndCopy => "02_BRAND_IDENTITY",
            Self::UiUxSpec => "03_UX_FLOW",
            Self::Architecture => "04_DESIGN_TOKENS",
            Self::EpicsAndStories => "05_SCREEN_SPECS",
            Self::DatabaseSpec => "06_DATA_CONTRACT",
            Self::CrossDependencies => "07_COMPONENT_REGISTRY",
            Self::ApiGuidelines => "08_INTERACTION_STATES",
            Self::SecurityTenancy => "09_QA_ACCEPTANCE",
        }
    }

    /// Deprecated pre-Story-17.3 legacy iWish filename preserved for non-destructive read-compat fallback.
    pub fn legacy_alias(&self) -> &'static str {
        match self {
            Self::ProductOverview => "01-product-overview.md",
            Self::DatabaseSpec => "02-database-spec.md",
            Self::UiUxSpec => "03-ui-ux-spec.md",
            Self::Architecture => "04-architecture.md",
            Self::EpicsAndStories => "05-epics-and-stories.md",
            Self::CrossDependencies => "06-cross-dependencies.md",
            Self::ApiGuidelines => "07-api-guidelines.md",
            Self::SecurityTenancy => "08-security-tenancy.md",
            Self::DataAndCopy => "09-data-and-copy.md",
        }
    }

    /// Returns true if `raw` matches one of the 9 deprecated legacy `01-product-overview.md`..`09-data-and-copy.md` aliases.
    pub fn is_legacy_alias(raw: &str) -> bool {
        matches!(
            raw,
            "01-product-overview.md"
                | "02-database-spec.md"
                | "03-ui-ux-spec.md"
                | "04-architecture.md"
                | "05-epics-and-stories.md"
                | "06-cross-dependencies.md"
                | "07-api-guidelines.md"
                | "08-security-tenancy.md"
                | "09-data-and-copy.md"
        )
    }

    /// Canonical `.cowok-design/specs/` unnumbered filename (Story 17.9 2-Tier Living Spec).
    pub fn unnumbered_filename(&self) -> &'static str {
        match self {
            Self::ProductOverview => "PROJECT_CONTEXT.md",
            Self::DataAndCopy => "BRAND_IDENTITY.md",
            Self::UiUxSpec => "BLUEPRINT.md",
            Self::Architecture => "DESIGN_TOKENS.md",
            Self::EpicsAndStories => "SURFACE_SPECS.md",
            Self::DatabaseSpec => "DATA_CONTRACT.md",
            Self::CrossDependencies => "PATTERN_LIBRARY.md",
            Self::ApiGuidelines => "CRAFT_AND_INTERACTION.md",
            Self::SecurityTenancy => "QA_AND_BINDING.md",
        }
    }

    /// Canonical unnumbered stem (`PROJECT_CONTEXT` .. `QA_AND_BINDING`).
    pub fn unnumbered_stem(&self) -> &'static str {
        match self {
            Self::ProductOverview => "PROJECT_CONTEXT",
            Self::DataAndCopy => "BRAND_IDENTITY",
            Self::UiUxSpec => "BLUEPRINT",
            Self::Architecture => "DESIGN_TOKENS",
            Self::EpicsAndStories => "SURFACE_SPECS",
            Self::DatabaseSpec => "DATA_CONTRACT",
            Self::CrossDependencies => "PATTERN_LIBRARY",
            Self::ApiGuidelines => "CRAFT_AND_INTERACTION",
            Self::SecurityTenancy => "QA_AND_BINDING",
        }
    }

    /// Returns the Story 17.9 tier (`ProjectUniversal` for Tier-1 vs `DeliverableCapsule` for Tier-2).
    pub fn tier(&self) -> SpecTier {
        match self {
            Self::ProductOverview
            | Self::DataAndCopy
            | Self::Architecture
            | Self::CrossDependencies => SpecTier::ProjectUniversal,
            Self::UiUxSpec
            | Self::EpicsAndStories
            | Self::DatabaseSpec
            | Self::ApiGuidelines
            | Self::SecurityTenancy => SpecTier::DeliverableCapsule,
        }
    }

    /// Strictly parses a raw filename against the 9 canonical FE/UIUX Living Spec keys,
    /// their 9 Story 17.9 unnumbered filenames, and their non-destructive legacy `.md` aliases.
    /// Traversal attempts (`../`, `\`), null bytes, extensionless stems, or unknown keys
    /// return `HarnessError::InvalidSpecKey`.
    pub fn parse(raw: &str) -> Result<Self, HarnessError> {
        match raw {
            "01_PRODUCT_BRIEF.md" | "PROJECT_CONTEXT.md" | "01-product-overview.md" => {
                Ok(Self::ProductOverview)
            }
            "02_BRAND_IDENTITY.md" | "BRAND_IDENTITY.md" | "09-data-and-copy.md" => {
                Ok(Self::DataAndCopy)
            }
            "03_UX_FLOW.md" | "BLUEPRINT.md" | "03-ui-ux-spec.md" => Ok(Self::UiUxSpec),
            "04_DESIGN_TOKENS.md" | "DESIGN_TOKENS.md" | "04-architecture.md" => {
                Ok(Self::Architecture)
            }
            "05_SCREEN_SPECS.md" | "SURFACE_SPECS.md" | "05-epics-and-stories.md" => {
                Ok(Self::EpicsAndStories)
            }
            "06_DATA_CONTRACT.md" | "DATA_CONTRACT.md" | "02-database-spec.md" => {
                Ok(Self::DatabaseSpec)
            }
            "07_COMPONENT_REGISTRY.md" | "PATTERN_LIBRARY.md" | "06-cross-dependencies.md" => {
                Ok(Self::CrossDependencies)
            }
            "08_INTERACTION_STATES.md" | "CRAFT_AND_INTERACTION.md" | "07-api-guidelines.md" => {
                Ok(Self::ApiGuidelines)
            }
            "09_QA_ACCEPTANCE.md" | "QA_AND_BINDING.md" | "08-security-tenancy.md" => {
                Ok(Self::SecurityTenancy)
            }
            _ => Err(HarnessError::InvalidSpecKey {
                key: raw.to_string(),
            }),
        }
    }

    /// Parses either a V25 hidden spec stem (`01_PRODUCT_BRIEF` .. `09_QA_ACCEPTANCE`),
    /// an unnumbered Story 17.9 stem (`PROJECT_CONTEXT` .. `QA_AND_BINDING`),
    /// or a full `.md` canonical/unnumbered/legacy filename.
    pub fn parse_hidden_key(raw: &str) -> Result<Self, HarnessError> {
        match raw {
            "01_PRODUCT_BRIEF" | "PROJECT_CONTEXT" => Ok(Self::ProductOverview),
            "02_BRAND_IDENTITY" | "BRAND_IDENTITY" => Ok(Self::DataAndCopy),
            "03_UX_FLOW" | "BLUEPRINT" => Ok(Self::UiUxSpec),
            "04_DESIGN_TOKENS" | "DESIGN_TOKENS" => Ok(Self::Architecture),
            "05_SCREEN_SPECS" | "SURFACE_SPECS" => Ok(Self::EpicsAndStories),
            "06_DATA_CONTRACT" | "DATA_CONTRACT" => Ok(Self::DatabaseSpec),
            "07_COMPONENT_REGISTRY" | "PATTERN_LIBRARY" => Ok(Self::CrossDependencies),
            "08_INTERACTION_STATES" | "CRAFT_AND_INTERACTION" => Ok(Self::ApiGuidelines),
            "09_QA_ACCEPTANCE" | "QA_AND_BINDING" => Ok(Self::SecurityTenancy),
            other => Self::parse(other),
        }
    }

    /// Backward-compatible alias parser accepting stems, unnumbered filenames, numbered filenames, and legacy dashed aliases.
    pub fn from_str_or_alias(raw: &str) -> Result<Self, HarnessError> {
        Self::parse_hidden_key(raw)
    }
}

/// Deliverable kind for Story 17.9 Tier-2 Per-Deliverable Capsules.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(TS))]
#[cfg_attr(
    feature = "ts",
    ts(export, export_to = "../../../packages/shared-types/src/generated/")
)]
#[serde(rename_all = "snake_case")]
pub enum DeliverableKind {
    App,
    Website,
    Deck,
}

impl DeliverableKind {
    pub const ALL: [DeliverableKind; 3] = [Self::App, Self::Website, Self::Deck];

    pub fn as_str(&self) -> &'static str {
        match self {
            Self::App => "app",
            Self::Website => "website",
            Self::Deck => "deck",
        }
    }

    pub fn dir_segment(&self) -> &'static str {
        match self {
            Self::App => "apps",
            Self::Website => "websites",
            Self::Deck => "decks",
        }
    }

    pub fn parse(raw: &str) -> Result<Self, HarnessError> {
        match raw.trim().to_ascii_lowercase().as_str() {
            "app" | "apps" | "web_app" | "webapp" => Ok(Self::App),
            "website" | "websites" | "web" => Ok(Self::Website),
            "deck" | "decks" | "presentation" => Ok(Self::Deck),
            _ => Err(HarnessError::ValidationFailed {
                reason: format!(
                    "INVALID_DELIVERABLE_KIND: expected 'app', 'website', or 'deck', got '{raw}'"
                ),
            }),
        }
    }
}

impl fmt::Display for DeliverableKind {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}", self.as_str())
    }
}

impl FromStr for DeliverableKind {
    type Err = HarnessError;

    fn from_str(s: &str) -> Result<Self, Self::Err> {
        Self::parse(s)
    }
}

/// Spec architectural tier in Story 17.9 (`ProjectUniversal` = Tier 1, `DeliverableCapsule` = Tier 2).
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(TS))]
#[cfg_attr(
    feature = "ts",
    ts(export, export_to = "../../../packages/shared-types/src/generated/")
)]
#[serde(rename_all = "snake_case")]
pub enum SpecTier {
    ProjectUniversal,
    DeliverableCapsule,
}

impl SpecTier {
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::ProjectUniversal => "project_universal",
            Self::DeliverableCapsule => "deliverable_capsule",
        }
    }
}

/// Tier-1 Project Universal Living Spec Keys (`.cowok-design/specs/`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash)]
#[cfg_attr(feature = "ts", derive(TS))]
#[cfg_attr(
    feature = "ts",
    ts(
        export,
        export_to = "../../../packages/shared-types/src/generated/",
        type = "\"PROJECT_CONTEXT.md\" | \"BRAND_IDENTITY.md\" | \"DESIGN_TOKENS.md\" | \"PATTERN_LIBRARY.md\""
    )
)]
pub enum ProjectSpecKey {
    ProjectContext,
    BrandIdentity,
    DesignTokens,
    PatternLibrary,
}

impl ProjectSpecKey {
    pub const ALL: [ProjectSpecKey; 4] = [
        Self::ProjectContext,
        Self::BrandIdentity,
        Self::DesignTokens,
        Self::PatternLibrary,
    ];

    pub fn as_str(&self) -> &'static str {
        match self {
            Self::ProjectContext => "PROJECT_CONTEXT.md",
            Self::BrandIdentity => "BRAND_IDENTITY.md",
            Self::DesignTokens => "DESIGN_TOKENS.md",
            Self::PatternLibrary => "PATTERN_LIBRARY.md",
        }
    }

    pub fn stem(&self) -> &'static str {
        match self {
            Self::ProjectContext => "PROJECT_CONTEXT",
            Self::BrandIdentity => "BRAND_IDENTITY",
            Self::DesignTokens => "DESIGN_TOKENS",
            Self::PatternLibrary => "PATTERN_LIBRARY",
        }
    }

    pub fn to_canonical(&self) -> CanonicalSpecKey {
        match self {
            Self::ProjectContext => CanonicalSpecKey::ProductOverview,
            Self::BrandIdentity => CanonicalSpecKey::DataAndCopy,
            Self::DesignTokens => CanonicalSpecKey::Architecture,
            Self::PatternLibrary => CanonicalSpecKey::CrossDependencies,
        }
    }

    pub fn parse(raw: &str) -> Result<Self, HarnessError> {
        match raw {
            "PROJECT_CONTEXT.md"
            | "PROJECT_CONTEXT"
            | "01_PRODUCT_BRIEF.md"
            | "01_PRODUCT_BRIEF"
            | "01-product-overview.md" => Ok(Self::ProjectContext),
            "BRAND_IDENTITY.md"
            | "BRAND_IDENTITY"
            | "02_BRAND_IDENTITY.md"
            | "02_BRAND_IDENTITY"
            | "09-data-and-copy.md" => Ok(Self::BrandIdentity),
            "DESIGN_TOKENS.md"
            | "DESIGN_TOKENS"
            | "04_DESIGN_TOKENS.md"
            | "04_DESIGN_TOKENS"
            | "04-architecture.md" => Ok(Self::DesignTokens),
            "PATTERN_LIBRARY.md"
            | "PATTERN_LIBRARY"
            | "07_COMPONENT_REGISTRY.md"
            | "07_COMPONENT_REGISTRY"
            | "06-cross-dependencies.md" => Ok(Self::PatternLibrary),
            _ => Err(HarnessError::InvalidSpecKey {
                key: raw.to_string(),
            }),
        }
    }
}

impl fmt::Display for ProjectSpecKey {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}", self.as_str())
    }
}

impl FromStr for ProjectSpecKey {
    type Err = HarnessError;

    fn from_str(s: &str) -> Result<Self, Self::Err> {
        Self::parse(s)
    }
}

impl Serialize for ProjectSpecKey {
    fn serialize<S>(&self, serializer: S) -> Result<S::Ok, S::Error>
    where
        S: Serializer,
    {
        serializer.serialize_str(self.as_str())
    }
}

struct ProjectSpecKeyVisitor;

impl<'de> Visitor<'de> for ProjectSpecKeyVisitor {
    type Value = ProjectSpecKey;

    fn expecting(&self, formatter: &mut fmt::Formatter) -> fmt::Result {
        formatter
            .write_str("one of the 4 Tier-1 ProjectSpecKey filenames, e.g. 'PROJECT_CONTEXT.md'")
    }

    fn visit_str<E>(self, value: &str) -> Result<ProjectSpecKey, E>
    where
        E: de::Error,
    {
        ProjectSpecKey::parse(value).map_err(|_| {
            de::Error::custom(format!(
                "INVALID_SPEC_KEY: '{}' is not a valid Tier-1 ProjectSpecKey",
                value
            ))
        })
    }
}

impl<'de> Deserialize<'de> for ProjectSpecKey {
    fn deserialize<D>(deserializer: D) -> Result<Self, D::Error>
    where
        D: Deserializer<'de>,
    {
        deserializer.deserialize_str(ProjectSpecKeyVisitor)
    }
}

/// Tier-2 Per-Deliverable Capsule Spec Keys (`.cowok-design/deliverables/<kind>/<slug>/`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash)]
#[cfg_attr(feature = "ts", derive(TS))]
#[cfg_attr(
    feature = "ts",
    ts(
        export,
        export_to = "../../../packages/shared-types/src/generated/",
        type = "\"BLUEPRINT.md\" | \"SURFACE_SPECS.md\" | \"DATA_CONTRACT.md\" | \"CRAFT_AND_INTERACTION.md\" | \"QA_AND_BINDING.md\""
    )
)]
pub enum DeliverableSpecKey {
    Blueprint,
    SurfaceSpecs,
    DataContract,
    CraftAndInteraction,
    QaAndBinding,
}

impl DeliverableSpecKey {
    pub const ALL: [DeliverableSpecKey; 5] = [
        Self::Blueprint,
        Self::SurfaceSpecs,
        Self::DataContract,
        Self::CraftAndInteraction,
        Self::QaAndBinding,
    ];

    pub fn as_str(&self) -> &'static str {
        match self {
            Self::Blueprint => "BLUEPRINT.md",
            Self::SurfaceSpecs => "SURFACE_SPECS.md",
            Self::DataContract => "DATA_CONTRACT.md",
            Self::CraftAndInteraction => "CRAFT_AND_INTERACTION.md",
            Self::QaAndBinding => "QA_AND_BINDING.md",
        }
    }

    pub fn stem(&self) -> &'static str {
        match self {
            Self::Blueprint => "BLUEPRINT",
            Self::SurfaceSpecs => "SURFACE_SPECS",
            Self::DataContract => "DATA_CONTRACT",
            Self::CraftAndInteraction => "CRAFT_AND_INTERACTION",
            Self::QaAndBinding => "QA_AND_BINDING",
        }
    }

    pub fn to_canonical(&self) -> CanonicalSpecKey {
        match self {
            Self::Blueprint => CanonicalSpecKey::UiUxSpec,
            Self::SurfaceSpecs => CanonicalSpecKey::EpicsAndStories,
            Self::DataContract => CanonicalSpecKey::DatabaseSpec,
            Self::CraftAndInteraction => CanonicalSpecKey::ApiGuidelines,
            Self::QaAndBinding => CanonicalSpecKey::SecurityTenancy,
        }
    }

    pub fn parse(raw: &str) -> Result<Self, HarnessError> {
        match raw {
            "BLUEPRINT.md" | "BLUEPRINT" | "03_UX_FLOW.md" | "03_UX_FLOW" | "03-ui-ux-spec.md" => {
                Ok(Self::Blueprint)
            }
            "SURFACE_SPECS.md"
            | "SURFACE_SPECS"
            | "05_SCREEN_SPECS.md"
            | "05_SCREEN_SPECS"
            | "05-epics-and-stories.md" => Ok(Self::SurfaceSpecs),
            "DATA_CONTRACT.md"
            | "DATA_CONTRACT"
            | "06_DATA_CONTRACT.md"
            | "06_DATA_CONTRACT"
            | "02-database-spec.md" => Ok(Self::DataContract),
            "CRAFT_AND_INTERACTION.md"
            | "CRAFT_AND_INTERACTION"
            | "08_INTERACTION_STATES.md"
            | "08_INTERACTION_STATES"
            | "07-api-guidelines.md" => Ok(Self::CraftAndInteraction),
            "QA_AND_BINDING.md"
            | "QA_AND_BINDING"
            | "09_QA_ACCEPTANCE.md"
            | "09_QA_ACCEPTANCE"
            | "08-security-tenancy.md" => Ok(Self::QaAndBinding),
            _ => Err(HarnessError::InvalidSpecKey {
                key: raw.to_string(),
            }),
        }
    }
}

impl fmt::Display for DeliverableSpecKey {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}", self.as_str())
    }
}

impl FromStr for DeliverableSpecKey {
    type Err = HarnessError;

    fn from_str(s: &str) -> Result<Self, Self::Err> {
        Self::parse(s)
    }
}

impl Serialize for DeliverableSpecKey {
    fn serialize<S>(&self, serializer: S) -> Result<S::Ok, S::Error>
    where
        S: Serializer,
    {
        serializer.serialize_str(self.as_str())
    }
}

struct DeliverableSpecKeyVisitor;

impl<'de> Visitor<'de> for DeliverableSpecKeyVisitor {
    type Value = DeliverableSpecKey;

    fn expecting(&self, formatter: &mut fmt::Formatter) -> fmt::Result {
        formatter.write_str("one of the 5 Tier-2 DeliverableSpecKey filenames, e.g. 'BLUEPRINT.md'")
    }

    fn visit_str<E>(self, value: &str) -> Result<DeliverableSpecKey, E>
    where
        E: de::Error,
    {
        DeliverableSpecKey::parse(value).map_err(|_| {
            de::Error::custom(format!(
                "INVALID_SPEC_KEY: '{}' is not a valid Tier-2 DeliverableSpecKey",
                value
            ))
        })
    }
}

impl<'de> Deserialize<'de> for DeliverableSpecKey {
    fn deserialize<D>(deserializer: D) -> Result<Self, D::Error>
    where
        D: Deserializer<'de>,
    {
        deserializer.deserialize_str(DeliverableSpecKeyVisitor)
    }
}

impl fmt::Display for CanonicalSpecKey {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}", self.as_str())
    }
}

impl FromStr for CanonicalSpecKey {
    type Err = HarnessError;

    fn from_str(s: &str) -> Result<Self, Self::Err> {
        Self::parse(s)
    }
}

impl Serialize for CanonicalSpecKey {
    fn serialize<S>(&self, serializer: S) -> Result<S::Ok, S::Error>
    where
        S: Serializer,
    {
        serializer.serialize_str(self.as_str())
    }
}

struct CanonicalSpecKeyVisitor;

impl<'de> Visitor<'de> for CanonicalSpecKeyVisitor {
    type Value = CanonicalSpecKey;

    fn expecting(&self, formatter: &mut fmt::Formatter) -> fmt::Result {
        formatter.write_str(
            "one of the 9 canonical FE/UIUX Living Spec filenames, e.g. '01_PRODUCT_BRIEF.md'",
        )
    }

    fn visit_str<E>(self, value: &str) -> Result<CanonicalSpecKey, E>
    where
        E: de::Error,
    {
        CanonicalSpecKey::parse(value).map_err(|_| {
            de::Error::custom(format!(
                "INVALID_SPEC_KEY: '{}' is not one of the 9 canonical spec keys",
                value
            ))
        })
    }
}

impl<'de> Deserialize<'de> for CanonicalSpecKey {
    fn deserialize<D>(deserializer: D) -> Result<Self, D::Error>
    where
        D: Deserializer<'de>,
    {
        deserializer.deserialize_str(CanonicalSpecKeyVisitor)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn story_17_3_canonical_9_fe_uiux_spec_keys_and_legacy_alias_mapping() {
        let expected = [
            (
                "01_PRODUCT_BRIEF.md",
                "01-product-overview.md",
                "01_PRODUCT_BRIEF",
            ),
            (
                "02_BRAND_IDENTITY.md",
                "09-data-and-copy.md",
                "02_BRAND_IDENTITY",
            ),
            ("03_UX_FLOW.md", "03-ui-ux-spec.md", "03_UX_FLOW"),
            (
                "04_DESIGN_TOKENS.md",
                "04-architecture.md",
                "04_DESIGN_TOKENS",
            ),
            (
                "05_SCREEN_SPECS.md",
                "05-epics-and-stories.md",
                "05_SCREEN_SPECS",
            ),
            (
                "06_DATA_CONTRACT.md",
                "02-database-spec.md",
                "06_DATA_CONTRACT",
            ),
            (
                "07_COMPONENT_REGISTRY.md",
                "06-cross-dependencies.md",
                "07_COMPONENT_REGISTRY",
            ),
            (
                "08_INTERACTION_STATES.md",
                "07-api-guidelines.md",
                "08_INTERACTION_STATES",
            ),
            (
                "09_QA_ACCEPTANCE.md",
                "08-security-tenancy.md",
                "09_QA_ACCEPTANCE",
            ),
        ];
        assert_eq!(CanonicalSpecKey::ALL.len(), 9);
        for (key, (canon, legacy, hidden)) in CanonicalSpecKey::ALL.iter().zip(expected.iter()) {
            assert_eq!(key.as_str(), *canon);
            assert_eq!(key.legacy_alias(), *legacy);
            assert_eq!(key.hidden_spec_key(), *hidden);
            assert_eq!(CanonicalSpecKey::parse(canon).unwrap(), *key);
            assert_eq!(CanonicalSpecKey::parse(legacy).unwrap(), *key);
            assert_eq!(CanonicalSpecKey::parse_hidden_key(hidden).unwrap(), *key);
            assert!(CanonicalSpecKey::is_legacy_alias(legacy));
            assert!(!CanonicalSpecKey::is_legacy_alias(canon));
        }
    }

    #[test]
    fn story_17_9_two_tier_spec_keys_and_backward_compatible_aliases() {
        assert_eq!(DeliverableKind::App.as_str(), "app");
        assert_eq!(DeliverableKind::App.dir_segment(), "apps");
        assert_eq!(DeliverableKind::Website.as_str(), "website");
        assert_eq!(DeliverableKind::Website.dir_segment(), "websites");
        assert_eq!(DeliverableKind::Deck.as_str(), "deck");
        assert_eq!(DeliverableKind::Deck.dir_segment(), "decks");
        assert_eq!(
            DeliverableKind::parse("presentation").unwrap(),
            DeliverableKind::Deck
        );

        assert_eq!(ProjectSpecKey::ALL.len(), 4);
        for k in ProjectSpecKey::ALL {
            assert_eq!(ProjectSpecKey::parse(k.as_str()).unwrap(), k);
            assert_eq!(ProjectSpecKey::parse(k.stem()).unwrap(), k);
            let c = k.to_canonical();
            assert_eq!(c.tier(), SpecTier::ProjectUniversal);
            assert_eq!(c.unnumbered_filename(), k.as_str());
            assert_eq!(CanonicalSpecKey::parse(k.as_str()).unwrap(), c);
            assert_eq!(CanonicalSpecKey::parse_hidden_key(k.stem()).unwrap(), c);
            assert_eq!(ProjectSpecKey::parse(c.as_str()).unwrap(), k);
            assert_eq!(ProjectSpecKey::parse(c.hidden_spec_key()).unwrap(), k);
            assert_eq!(ProjectSpecKey::parse(c.legacy_alias()).unwrap(), k);
        }

        assert_eq!(DeliverableSpecKey::ALL.len(), 5);
        for k in DeliverableSpecKey::ALL {
            assert_eq!(DeliverableSpecKey::parse(k.as_str()).unwrap(), k);
            assert_eq!(DeliverableSpecKey::parse(k.stem()).unwrap(), k);
            let c = k.to_canonical();
            assert_eq!(c.tier(), SpecTier::DeliverableCapsule);
            assert_eq!(c.unnumbered_filename(), k.as_str());
            assert_eq!(CanonicalSpecKey::parse(k.as_str()).unwrap(), c);
            assert_eq!(CanonicalSpecKey::parse_hidden_key(k.stem()).unwrap(), c);
            assert_eq!(DeliverableSpecKey::parse(c.as_str()).unwrap(), k);
            assert_eq!(DeliverableSpecKey::parse(c.hidden_spec_key()).unwrap(), k);
            assert_eq!(DeliverableSpecKey::parse(c.legacy_alias()).unwrap(), k);
        }
    }
}
