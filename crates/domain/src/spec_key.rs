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

    /// Strictly parses a raw filename against the 9 canonical FE/UIUX Living Spec keys
    /// and their non-destructive legacy `.md` aliases.
    /// Traversal attempts (`../`, `\`), null bytes, extensionless stems, or unknown keys
    /// return `HarnessError::InvalidSpecKey`.
    pub fn parse(raw: &str) -> Result<Self, HarnessError> {
        match raw {
            "01_PRODUCT_BRIEF.md" | "01-product-overview.md" => Ok(Self::ProductOverview),
            "02_BRAND_IDENTITY.md" | "09-data-and-copy.md" => Ok(Self::DataAndCopy),
            "03_UX_FLOW.md" | "03-ui-ux-spec.md" => Ok(Self::UiUxSpec),
            "04_DESIGN_TOKENS.md" | "04-architecture.md" => Ok(Self::Architecture),
            "05_SCREEN_SPECS.md" | "05-epics-and-stories.md" => Ok(Self::EpicsAndStories),
            "06_DATA_CONTRACT.md" | "02-database-spec.md" => Ok(Self::DatabaseSpec),
            "07_COMPONENT_REGISTRY.md" | "06-cross-dependencies.md" => Ok(Self::CrossDependencies),
            "08_INTERACTION_STATES.md" | "07-api-guidelines.md" => Ok(Self::ApiGuidelines),
            "09_QA_ACCEPTANCE.md" | "08-security-tenancy.md" => Ok(Self::SecurityTenancy),
            _ => Err(HarnessError::InvalidSpecKey {
                key: raw.to_string(),
            }),
        }
    }

    /// Parses either a V25 hidden spec stem (`01_PRODUCT_BRIEF` .. `09_QA_ACCEPTANCE`)
    /// or a full `.md` canonical/legacy filename.
    pub fn parse_hidden_key(raw: &str) -> Result<Self, HarnessError> {
        match raw {
            "01_PRODUCT_BRIEF" => Ok(Self::ProductOverview),
            "02_BRAND_IDENTITY" => Ok(Self::DataAndCopy),
            "03_UX_FLOW" => Ok(Self::UiUxSpec),
            "04_DESIGN_TOKENS" => Ok(Self::Architecture),
            "05_SCREEN_SPECS" => Ok(Self::EpicsAndStories),
            "06_DATA_CONTRACT" => Ok(Self::DatabaseSpec),
            "07_COMPONENT_REGISTRY" => Ok(Self::CrossDependencies),
            "08_INTERACTION_STATES" => Ok(Self::ApiGuidelines),
            "09_QA_ACCEPTANCE" => Ok(Self::SecurityTenancy),
            other => Self::parse(other),
        }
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
}
