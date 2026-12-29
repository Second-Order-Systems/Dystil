//! Agent-safe retrieval over Dystil's sanitized evidence projection.
//!
//! Storage owns SQLite. This crate owns stable evidence identifiers, response
//! budgets, deduplication, deep links, and deterministic overview diagnosis so
//! every AI adapter observes the same behavior.

mod evidence;
mod overview;
mod period;
mod search;

pub use evidence::{Evidence, EvidenceId, EvidencePage};
pub use overview::{ActivityOverview, DataStatus, OverviewRequest, RetrievalHealth};
pub use search::{ContextRequest, RangeRequest, SearchPage, SearchRequest};

use sqlx::SqlitePool;
use thiserror::Error;

#[derive(Debug, Error)]
pub enum RetrievalError {
    #[error("invalid request: {0}")]
    InvalidRequest(String),
    #[error("evidence not found")]
    NotFound,
    #[error(transparent)]
    Storage(#[from] dystil_storage::StorageError),
}

pub type Result<T> = std::result::Result<T, RetrievalError>;

/// Days covered by overview and search when the caller gives no dates.
pub const DEFAULT_PERIOD_DAYS: u16 = 30;

#[derive(Clone)]
pub struct RetrievalService {
    pool: SqlitePool,
    default_days: u16,
}

impl RetrievalService {
    pub fn new(pool: SqlitePool) -> Self {
        Self {
            pool,
            default_days: DEFAULT_PERIOD_DAYS,
        }
    }

    pub fn with_default_days(mut self, days: u16) -> Self {
        self.default_days = days;
        self
    }

    pub fn default_days(&self) -> u16 {
        self.default_days
    }

    pub fn pool(&self) -> &SqlitePool {
        &self.pool
    }
}
