use chrono::{DateTime, SecondsFormat, Utc};

use crate::{Result, RetrievalError};

/// A validated time range. Bounds are normalized to UTC before they reach
/// SQLite, whose `datetime()` silently turns unparseable text into NULL and
/// reads a missing offset as UTC.
#[derive(Debug, Clone, Copy)]
pub(crate) struct Period {
    pub start: DateTime<Utc>,
    pub end: DateTime<Utc>,
}

impl Period {
    pub fn parse(start: &str, end: &str) -> Result<Self> {
        let start = parse_time(start, "start_time")?;
        let end = parse_time(end, "end_time")?;
        if start >= end {
            return Err(RetrievalError::InvalidRequest(
                "start_time must be before end_time".into(),
            ));
        }
        Ok(Self { start, end })
    }

    pub fn start_text(&self) -> String {
        self.start.to_rfc3339_opts(SecondsFormat::AutoSi, true)
    }

    pub fn end_text(&self) -> String {
        self.end.to_rfc3339_opts(SecondsFormat::AutoSi, true)
    }
}

fn parse_time(value: &str, field: &str) -> Result<DateTime<Utc>> {
    DateTime::parse_from_rfc3339(value)
        .map(|value| value.with_timezone(&Utc))
        .map_err(|_| {
            RetrievalError::InvalidRequest(format!(
                "{field} must be RFC3339 with an offset, for example 2026-12-28T21:54:00+05:30"
            ))
        })
}
