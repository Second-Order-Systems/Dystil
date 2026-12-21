use std::path::PathBuf;
use std::sync::Arc;

use async_trait::async_trait;
use dystil_engine::{DystilEngine, EngineConfig, EngineHost};
use dystil_sync::{LocalSyncPermissions, SyncDiagnostics};
use dystil_telemetry::{ErrorKind, Outcome, StorageOperationKind};
use tauri::{AppHandle, Manager};
use tokio::sync::Mutex;

static ENGINE_TASK: std::sync::OnceLock<Mutex<Option<tauri::async_runtime::JoinHandle<()>>>> =
    std::sync::OnceLock::new();

fn engine_task() -> &'static Mutex<Option<tauri::async_runtime::JoinHandle<()>>> {
    ENGINE_TASK.get_or_init(|| Mutex::new(None))
}

struct TauriEngineHost {
    app: AppHandle,
}

fn resolve_local_sync_permissions(
    consent: crate::store::SyncConsent,
    image_sync_disabled: bool,
) -> LocalSyncPermissions {
    LocalSyncPermissions {
        segments: consent.segments,
        screenshots: consent.screenshots && !image_sync_disabled,
    }
}

#[async_trait]
impl EngineHost for TauriEngineHost {
    async fn device_token(&self) -> Result<Option<String>, String> {
        crate::auth::current_device_token().await
    }

    async fn machine_id(&self) -> Result<String, String> {
        let data_dir = crate::log_files::get_data_dir(&self.app).map_err(|err| err.to_string())?;
        dystil_storage::get_or_create_machine_id(data_dir).map_err(|err| err.to_string())
    }

    async fn cloud_base_url(&self) -> Result<String, String> {
        crate::auth::cloud_base_url()
    }

    async fn capture_db_path(&self) -> Result<PathBuf, String> {
        crate::log_files::get_data_dir(&self.app)
            .map(|dir| dir.join("db.sqlite"))
            .map_err(|err| err.to_string())
    }

    async fn sync_state_path(&self) -> Result<PathBuf, String> {
        crate::log_files::get_data_dir(&self.app)
            .map(|dir| dir.join("dystil-segment-sync.sqlite"))
            .map_err(|err| err.to_string())
    }

    async fn semantic_tree_store_path(&self) -> Result<Option<PathBuf>, String> {
        crate::log_files::get_data_dir(&self.app)
            .map(|dir| Some(dir.join("data").join("semantic-tree-samples.sqlite")))
            .map_err(|err| err.to_string())
    }

    async fn on_device_token_invalid(&self) -> Result<bool, String> {
        crate::auth::clear_and_re_register_device_token().await
    }

    async fn local_sync_permissions(&self) -> Result<LocalSyncPermissions, String> {
        if !crate::app_policy::observation_allowed(&self.app, crate::app_policy::current()) {
            return Ok(resolve_local_sync_permissions(
                crate::store::SyncConsent::default(),
                false,
            ));
        }
        let settings = crate::store::SettingsStore::get(&self.app)?.unwrap_or_default();
        let consent = settings.sync_consent.effective();
        let image_sync_disabled = crate::store::image_sync_disabled_by_env();
        if image_sync_disabled {
            tracing::info!(
                "dystil-sync: image sync disabled by DYSTIL_IMAGE_SYNC; segment sync remains enabled"
            );
        }
        Ok(resolve_local_sync_permissions(consent, image_sync_disabled))
    }

    async fn app_version(&self) -> Result<Option<String>, String> {
        Ok(Some(env!("CARGO_PKG_VERSION").to_string()))
    }

    async fn build_channel(&self) -> Result<Option<String>, String> {
        Ok(Some(
            if cfg!(debug_assertions) {
                "local"
            } else {
                "prod"
            }
            .to_string(),
        ))
    }

    async fn record_sync_iteration(&self, outcome: Outcome, error: Option<ErrorKind>) {
        let telemetry = {
            self.app
                .state::<crate::recording::RecordingState>()
                .server
                .lock()
                .await
                .as_ref()
                .map(|server| server.telemetry.clone())
        };
        if let Some(telemetry) = telemetry {
            telemetry.record_sync_iteration(outcome, error);
        }
    }

    async fn record_sync_diagnostics(&self, diagnostics: SyncDiagnostics) {
        let telemetry = {
            self.app
                .state::<crate::recording::RecordingState>()
                .server
                .lock()
                .await
                .as_ref()
                .map(|server| server.telemetry.clone())
        };
        if let Some(telemetry) = telemetry {
            telemetry.record_sync_diagnostics(dystil_telemetry::SyncDiagnostics {
                iteration_duration_ms: diagnostics.iteration_duration_ms,
                segment_duration_ms: diagnostics.segment_duration_ms,
                image_duration_ms: diagnostics.image_duration_ms,
                image_candidates_scanned: diagnostics.image_candidates_scanned as u64,
                image_candidates_selected: diagnostics.image_candidates_selected as u64,
                images_prepared: diagnostics.images_prepared as u64,
                image_bytes_prepared: diagnostics.image_bytes_prepared,
            });
        }
    }

    async fn set_sync_active(&self, active: bool) {
        let telemetry = {
            self.app
                .state::<crate::recording::RecordingState>()
                .server
                .lock()
                .await
                .as_ref()
                .map(|server| server.telemetry.clone())
        };
        if let Some(telemetry) = telemetry {
            telemetry.set_sync_active(active);
        }
    }

    async fn record_storage_operation(
        &self,
        operation: StorageOperationKind,
        outcome: Outcome,
        error: Option<ErrorKind>,
    ) {
        let telemetry = {
            self.app
                .state::<crate::recording::RecordingState>()
                .server
                .lock()
                .await
                .as_ref()
                .map(|server| server.telemetry.clone())
        };
        if let Some(telemetry) = telemetry {
            telemetry.record_storage_operation(operation, outcome, error);
        }
    }
}

fn spawn(app: AppHandle) -> tauri::async_runtime::JoinHandle<()> {
    let host = Arc::new(TauriEngineHost { app });
    let engine = DystilEngine::new(EngineConfig::default());
    tauri::async_runtime::spawn(async move {
        engine.run_forever(host).await;
    })
}

pub async fn reconcile(app: AppHandle) -> Result<(), String> {
    let settings = crate::store::SettingsStore::get(&app)?.unwrap_or_default();
    let policy = crate::app_policy::current();
    let permitted = crate::app_policy::observation_allowed(&app, policy)
        && settings.sync_consent.effective().segments
        && matches!(policy.capture.sync, crate::app_policy::SyncPolicy::Required)
        && crate::auth::current_device_token().await?.is_some();
    let mut task = engine_task().lock().await;
    if permitted {
        if task
            .as_ref()
            .is_none_or(|handle| handle.inner().is_finished())
        {
            *task = Some(spawn(app));
        }
    } else if let Some(handle) = task.take() {
        handle.abort();
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn image_override_disables_only_screenshot_sync() {
        let permissions = resolve_local_sync_permissions(
            crate::store::SyncConsent {
                segments: true,
                screenshots: true,
            },
            true,
        );

        assert!(permissions.segments);
        assert!(!permissions.screenshots);
    }

    #[test]
    fn image_sync_remains_enabled_without_override() {
        let permissions = resolve_local_sync_permissions(
            crate::store::SyncConsent {
                segments: true,
                screenshots: true,
            },
            false,
        );

        assert!(permissions.segments);
        assert!(permissions.screenshots);
    }
}
